// Use Spark's official extended encoder to preserve float32 centers and HDR color.
import {utils} from '@sparkjsdev/spark';
import fs from 'node:fs';
import readline from 'node:readline';
import {gzipSync} from 'node:zlib';

for await (const line of readline.createInterface({input: process.stdin})) {
  try {
    const {input, output} = JSON.parse(line);
    const bytes = fs.readFileSync(input);
    if (bytes.byteLength % (14 * 4)) throw Error('Expected 14 float32 values per Gaussian');
    const values = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
    const count = values.length / 14;
    const arrays = [new Uint32Array(count * 4), new Uint32Array(count * 4)];
    for (let index = 0; index < count; index++) {
      const offset = index * 14;
      utils.encodeExtSplat(
        arrays, index,
        values[offset], values[offset + 1], values[offset + 2],
        values[offset + 3], values[offset + 4], values[offset + 5],
        values[offset + 7], values[offset + 8], values[offset + 9], values[offset + 6],
        values[offset + 13], values[offset + 10], values[offset + 11], values[offset + 12],
      );
    }
    // Store A for every Gaussian, followed by B for every Gaussian.
    const words = new Uint32Array(count * 8);
    words.set(arrays[0]);
    words.set(arrays[1], count * 4);
    const temporary = output + '.tmp';
    fs.writeFileSync(temporary, gzipSync(new Uint8Array(words.buffer), {level: 1}));
    for (let attempt = 0; ; attempt++) {
      try {
        fs.renameSync(temporary, output);
        break;
      } catch (error) {
        if (attempt >= 39) throw error;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    }
    console.log(JSON.stringify({count, bytes: fs.statSync(output).size, format: 'extended'}));
  } catch (error) {
    console.log(JSON.stringify({error: String(error)}));
  }
}
