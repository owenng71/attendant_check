import { MongoClient, Db } from "mongodb";
import { getServerEnv } from "@/lib/env";

declare global {
  var __vguMongoClientPromise: Promise<MongoClient> | undefined;
}

export async function getMongoClient(): Promise<MongoClient> {
  if (!global.__vguMongoClientPromise) {
    const env = getServerEnv();
    const client = new MongoClient(env.mongodbUri);
    global.__vguMongoClientPromise = client.connect();
  }
  return global.__vguMongoClientPromise;
}

export async function getDb(): Promise<Db> {
  const client = await getMongoClient();
  return client.db(getServerEnv().mongodbDb);
}
