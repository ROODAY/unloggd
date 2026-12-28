import { build } from "vite";

export default async function () {
  await build({ logLevel: "warn" });
}
