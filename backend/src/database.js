// Selects the MongoDB connection and manages the embedded fallback.
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { MongoClient } from "mongodb";

const localUri = "mongodb://127.0.0.1:27017";
const embeddedPath = fileURLToPath(new URL("../../.data/mongo", import.meta.url));

// Opens a client with a timeout and durable writes.
async function connect(uri, timeout) {
  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: timeout,
    writeConcern: { w: "majority", j: true },
  });
  try {
    await client.connect();
    return client;
  } catch (error) {
    await client.close();
    throw error;
  }
}

// Uses the configured URI or falls back to local and then embedded MongoDB.
export async function openDatabase(configuredUri) {
  if (configuredUri) {
    try {
      const client = await connect(configuredUri, 5000);
      return { client, close: () => client.close() };
    } catch {
      // Driver errors can contain connection details. Keep startup output credential-free.
      throw new Error(
        "Could not connect using MONGODB_URI. Check the URI, credentials, and network access."
      );
    }
  }

  try {
    const client = await connect(localUri, 2000);
    return { client, close: () => client.close() };
  } catch {
    console.log("No MongoDB found, using embedded database in .data/mongo");
  }

  let embedded;
  try {
    const { MongoMemoryServer } = await import("mongodb-memory-server");
    await mkdir(embeddedPath, { recursive: true });
    embedded = await MongoMemoryServer.create({
      instance: { dbPath: embeddedPath, ip: "127.0.0.1", storageEngine: "wiredTiger" },
    });
    const client = await connect(embedded.getUri(), 5000);
    return {
      client,
      // Closes the client and stops embedded MongoDB while keeping its data.
      async close() {
        try {
          await client.close();
        } finally {
          await embedded.stop({ doCleanup: false });
        }
      },
    };
  } catch {
    await embedded?.stop({ doCleanup: false });
    throw new Error(
      "Could not start embedded MongoDB. Check binary download access and write access to .data/mongo."
    );
  }
}
