import assert from "node:assert/strict";
import test from "node:test";
import { CELO } from "@altananetwork/sdk";
import { provisionPrivateKeyWallet } from "../scripts/altana-private-key-wallet.js";

const privateKey = `0x${"01".padStart(64, "0")}`;

test("private-key wallet provisioning requires explicit untagged confirmation", async () => {
  let clientCreated = false;
  await assert.rejects(
    provisionPrivateKeyWallet({
      privateKey,
      appCode: "agentvtu",
      confirmedUntaggedProvisioning: false,
      createClientImpl() {
        clientCreated = true;
      },
    }),
    /was not confirmed/,
  );
  assert.equal(clientCreated, false);
});

test("confirmed CLI provisioning opts in explicitly and returns only public wallet metadata", async () => {
  let clientOptions;
  let walletOptions;
  const result = await provisionPrivateKeyWallet({
    privateKey,
    appCode: "agentvtu",
    confirmedUntaggedProvisioning: true,
    createClientImpl(options) {
      clientOptions = options;
      return {
        async createWallet(options) {
          walletOptions = options;
          return { address: "0x1111111111111111111111111111111111111111" };
        },
      };
    },
  });

  assert.equal(clientOptions.allowUnattributedProvisioning, true);
  assert.equal(clientOptions.appCode, "agentvtu");
  assert.deepEqual(clientOptions.chains, [CELO]);
  assert.equal(walletOptions.signer.address, "0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf");
  assert.equal(Object.keys(walletOptions.signer).includes("_privateKey"), false);
  assert.deepEqual(result, {
    address: "0x1111111111111111111111111111111111111111",
    chains: ["Celo", "Ethereum"],
  });
});
