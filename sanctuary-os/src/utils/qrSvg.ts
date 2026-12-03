const VERSION_SPECS: Record<
  number,
  { size: number; dataCodewords: number; ecCodewords: number; alignCenter?: number }
> = {
  1: { size: 21, dataCodewords: 19, ecCodewords: 7 },
  2: { size: 25, dataCodewords: 34, ecCodewords: 10, alignCenter: 18 },
  3: { size: 29, dataCodewords: 55, ecCodewords: 15, alignCenter: 22 },
  4: { size: 33, dataCodewords: 80, ecCodewords: 20, alignCenter: 26 },
  5: { size: 37, dataCodewords: 108, ecCodewords: 26, alignCenter: 30 },
};

function gfMul(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function rsComputeRemainder(data: Uint8Array, degree: number): Uint8Array {
  const coef = new Uint8Array(degree);
  let root = 1;
  coef[degree - 1] = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      coef[j] = gfMul(coef[j], root) ^ (j + 1 < degree ? coef[j + 1] : 0);
    }
    root = gfMul(root, 0x02);
  }

  const result = new Uint8Array(degree);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ result[0];
    result.copyWithin(0, 1);
    result[degree - 1] = 0;
    for (let j = 0; j < degree; j++) {
      result[j] ^= gfMul(coef[j], factor);
    }
  }
  return result;
}

function computeFormatBits(mask: number): number {
  const data5 = (0b01 << 3) | (mask & 0x07); // ECC Level L = 01
  let rem = data5;
  for (let i = 0; i < 10; i++) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  }
  return ((data5 << 10) | rem) ^ 0x5412;
}

function applyMaskBit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function scoreMaskPenalty(modules: Uint8Array, size: number): number {
  let penalty = 0;
  for (let r = 0; r < size; r++) {
    let runColor = modules[r * size];
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      const v = modules[r * size + c];
      if (v === runColor) {
        runLen++;
        if (runLen === 5) penalty += 3;
        else if (runLen > 5) penalty += 1;
      } else {
        runColor = v;
        runLen = 1;
      }
    }
  }
  for (let c = 0; c < size; c++) {
    let runColor = modules[c];
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      const v = modules[r * size + c];
      if (v === runColor) {
        runLen++;
        if (runLen === 5) penalty += 3;
        else if (runLen > 5) penalty += 1;
      } else {
        runColor = v;
        runLen = 1;
      }
    }
  }
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = modules[r * size + c];
      if (
        v === modules[r * size + c + 1] &&
        v === modules[(r + 1) * size + c] &&
        v === modules[(r + 1) * size + c + 1]
      ) {
        penalty += 3;
      }
    }
  }
  return penalty;
}

/**
 * Encodes a UTF-8 string (up to 106 bytes) into an ISO/IEC 18004 QR boolean matrix
 * completely offline with zero external dependencies or network requests.
 */
export function encodeQrMatrix(text: string): boolean[][] | null {
  const utf8 = new TextEncoder().encode(text);
  let version = 0;
  for (let v = 1; v <= 5; v++) {
    if (utf8.length + 2 <= VERSION_SPECS[v].dataCodewords) {
      version = v;
      break;
    }
  }
  if (!version) return null;

  const spec = VERSION_SPECS[version];
  const { size, dataCodewords, ecCodewords, alignCenter } = spec;

  const bits: number[] = [];
  const appendBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };

  appendBits(0b0100, 4);
  appendBits(utf8.length, 8);
  for (let i = 0; i < utf8.length; i++) {
    appendBits(utf8[i], 8);
  }

  const capacityBits = dataCodewords * 8;
  appendBits(0, Math.min(4, capacityBits - bits.length));
  appendBits(0, (8 - (bits.length % 8)) % 8);
  let padToggle = 0;
  while (bits.length < capacityBits) {
    appendBits(padToggle % 2 === 0 ? 0xec : 0x11, 8);
    padToggle++;
  }

  const dataBytes = new Uint8Array(dataCodewords);
  for (let i = 0; i < bits.length; i++) {
    dataBytes[i >>> 3] |= bits[i] << (7 - (i & 7));
  }
  const ecBytes = rsComputeRemainder(dataBytes, ecCodewords);
  const allCodewords = new Uint8Array(dataCodewords + ecCodewords);
  allCodewords.set(dataBytes, 0);
  allCodewords.set(ecBytes, dataCodewords);

  const baseModules = new Uint8Array(size * size);
  const isFunction = new Uint8Array(size * size);
  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    baseModules[r * size + c] = dark ? 1 : 0;
    isFunction[r * size + c] = 1;
  };

  const drawFinder = (topR: number, leftC: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onRing = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFunc(topR + dr, leftC + dc, inOuter && (onRing || inCore));
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  if (alignCenter !== undefined) {
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        const dist = Math.max(Math.abs(dr), Math.abs(dc));
        setFunc(alignCenter + dr, alignCenter + dc, dist !== 1);
      }
    }
  }

  // Reserve format info cells & dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i++) {
    setFunc(8, size - 1 - i, false);
    if (i < 7) setFunc(size - 1 - i, 8, false);
  }
  setFunc(size - 8, 8, true);

  let bitIdx = 0;
  const totalDataBits = allCodewords.length * 8;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = right - dc;
        if (!isFunction[r * size + c]) {
          const dark =
            bitIdx < totalDataBits &&
            ((allCodewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) === 1;
          baseModules[r * size + c] = dark ? 1 : 0;
          bitIdx++;
        }
      }
    }
    upward = !upward;
  }

  const writeFormatInfo = (target: Uint8Array, mask: number) => {
    const fmt = computeFormatBits(mask);
    const getBit = (idx: number) => ((fmt >>> idx) & 1) === 1;
    const tlCols = [0, 1, 2, 3, 4, 5, 7, 8];
    for (let i = 0; i < 8; i++) {
      target[8 * size + tlCols[i]] = getBit(14 - i) ? 1 : 0;
    }
    const tlRows = [7, 5, 4, 3, 2, 1, 0];
    for (let i = 0; i < 7; i++) {
      target[tlRows[i] * size + 8] = getBit(6 - i) ? 1 : 0;
    }
    for (let i = 0; i < 7; i++) {
      target[(size - 1 - i) * size + 8] = getBit(14 - i) ? 1 : 0;
    }
    for (let i = 0; i < 8; i++) {
      target[8 * size + (size - 8 + i)] = getBit(7 - i) ? 1 : 0;
    }
    target[(size - 8) * size + 8] = 1;
  };

  let bestModules = baseModules;
  let bestScore = Number.POSITIVE_INFINITY;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = new Uint8Array(baseModules);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunction[r * size + c] && applyMaskBit(mask, r, c)) {
          candidate[r * size + c] ^= 1;
        }
      }
    }
    writeFormatInfo(candidate, mask);
    const score = scoreMaskPenalty(candidate, size);
    if (score < bestScore) {
      bestScore = score;
      bestModules = candidate;
    }
  }

  const out: boolean[][] = [];
  for (let r = 0; r < size; r++) {
    const row: boolean[] = [];
    for (let c = 0; c < size; c++) {
      row.push(bestModules[r * size + c] === 1);
    }
    out.push(row);
  }
  return out;
}

/**
 * Renders a scannable SVG data URI for a short URL or pairing code with a 3-module quiet zone.
 */
export function renderQrSvgDataUrl(text: string): string | null {
  const matrix = encodeQrMatrix(text);
  if (!matrix) return null;
  const n = matrix.length;
  const margin = 3;
  const viewSize = n + margin * 2;
  const paths: string[] = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c]) {
        paths.push(`M${c + margin},${r + margin}h1v1h-1z`);
      }
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewSize} ${viewSize}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#ffffff"/><path d="${paths.join("")}" fill="#050914"/></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
