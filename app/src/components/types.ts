export interface Account {
  username: string;
  userId: string;
  wallets: { address: string; chain_family: string }[];
  mock: boolean;
  createdAt: string;
}
