import { generateAutoLispCode, DEFAULT_LAYOUTS_CONFIG } from './lispGenerator.js';
import fs from 'fs';
import path from 'path';

const code = generateAutoLispCode(DEFAULT_LAYOUTS_CONFIG);
const outputPath = path.resolve(process.cwd(), 'generate_sheets.lsp');
fs.writeFileSync(outputPath, code);
console.log('Successfully updated generate_sheets.lsp on disk at:', outputPath);
