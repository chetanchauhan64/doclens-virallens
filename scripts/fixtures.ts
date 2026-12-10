import { writeFixtures } from "../tests/fixtures/documents.js";

await writeFixtures(process.argv[2]);
console.log("Synthetic fixtures generated.");
