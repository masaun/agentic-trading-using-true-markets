/** Minimal, dependency-free argv handling shared by the agent and the HTTP exec route. */

export interface Parsed {
  positionals: string[];
  flags: Record<string, string | true>;
}

/** Split a command line into tokens (supports "double" and 'single' quotes). Rejects shell metacharacters. */
export function tokenize(line: string): string[] {
  if (/[;&|`$<>\\\n\r]/.test(line)) throw new Error("Shell metacharacters are not allowed — one plain command per call");
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

/** `--key value`, `--key=value`, `--bool`. Flags listed in `bool` never consume a value. */
export function parseArgv(argv: string[], bool: string[] = []): Parsed {
  const positionals: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) {
      positionals.push(a);
      continue;
    }
    const [k, v] = a.slice(2).split(/=(.*)/s, 2);
    if (v !== undefined) flags[k] = v;
    else if (bool.includes(k) || i + 1 >= argv.length || argv[i + 1].startsWith("--")) flags[k] = true;
    else flags[k] = argv[++i];
  }
  return { positionals, flags };
}

export function numFlag(p: Parsed, name: string): number | undefined {
  const v = p.flags[name];
  if (v === undefined) return undefined;
  const n = Number(typeof v === "string" ? v.replace(/,/g, "") : NaN);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`--${name} must be a positive number`);
  return n;
}
