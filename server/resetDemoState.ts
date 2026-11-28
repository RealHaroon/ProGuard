import fs from 'node:fs';
import path from 'node:path';
import { loadDurableState, saveDurableState } from './persistentStore.ts';

const stateFiles = ['.proguard-server-state.json', '.propguard-server-state.json'];
const timestamp = new Date().toISOString().replace(/[:.]/g, '-');

for (const filename of stateFiles) {
  const source = path.resolve(process.cwd(), filename);
  if (!fs.existsSync(source)) continue;
  const backup = path.resolve(process.cwd(), `${filename}.backup.${timestamp}`);
  fs.renameSync(source, backup);
  console.log(`Backed up ${filename} to ${path.basename(backup)}`);
}

const seeded = loadDurableState();
saveDurableState(seeded);
console.log('ProGuard demo state reset to the built-in seed data.');
