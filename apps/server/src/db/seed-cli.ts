import { loadConfig } from '../config.js';
import { openDb } from './client.js';
import { seed } from './seed.js';

const config = loadConfig();
const db = openDb(config.databasePath);
seed(db);
console.log(`Seeded ${config.databasePath} with the fictional Ridgeline pilot (release v1).`);
