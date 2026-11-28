/** @type {import('next').NextConfig} */
export default {
  reactStrictMode: true,
  // The agent reads its skill files at run time. Without this, serverless builds (Vercel) can leave SKILL.md out.
  outputFileTracingIncludes: {
    "/api/agent": ["./src/app/api/agent/agent-skills/**/*.md"],
    "/api/agent/agent-skills": ["./src/app/api/agent/agent-skills/**/*.md"],
  },
};
