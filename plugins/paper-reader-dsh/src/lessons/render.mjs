import { readFileSync } from 'node:fs';

const example=new URL('./render-model.html',import.meta.url);

// Preview and prompt share the same offline page. Generated lessons may use a
// different layout, interaction model or visualization.
export function modelExample() {
  return readFileSync(example,'utf8');
}
