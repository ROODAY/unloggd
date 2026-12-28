import { openDb } from "../src/server/db";
import { seedDemo } from "../src/server/demo";
import { demoDbPath } from "../src/server/main";

seedDemo(openDb(demoDbPath()));
console.log("Sample data reset.");
