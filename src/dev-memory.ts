// Runs the API against an in-memory MongoDB with demo data: no database to install.
// Data is lost when the process stops.
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { start } from "./server.js";
import { seed } from "./scripts/seed.js";

const mongo = await MongoMemoryServer.create();
const uri = mongo.getUri("linksphere");
process.env.JWT_SECRET ||= "dev-only-secret-dev-only-secret-dev-only";
await start({ MONGODB_URI: uri });
await seed(mongoose.connection);
console.log("In-memory database ready with demo data. Demo login: demo@linksphere.dev / demo-password");
