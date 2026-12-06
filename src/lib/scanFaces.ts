// Signed panel numbers represent front (+) or back (-). Keep the label with
// the generated scan filename so downloads and archived originals carry it too.
export function scanFaceLabel(faces: number[]) {
  return [1, -1].map(sign => {
    const numbers = [...new Set(faces.filter(n => Number.isInteger(n) && n*sign >= 1 && n*sign <= 128)
      .map(Math.abs))].sort((a,b) => a-b);
    const ranges: string[] = [];
    for (let i = 0; i < numbers.length; i++) {
      const first = numbers[i];
      while (numbers[i+1] === numbers[i]+1) i++;
      ranges.push(first === numbers[i] ? String(first) : first+'-'+numbers[i]);
    }
    return ranges.length ? (sign === 1 ? 'Front ' : 'Back ') + ranges.join(',') : '';
  }).filter(Boolean).join('; ');
}

export function facesInScanName(name: string) {
  return /^scan-\d+ \[((?:Front|Back) [\d,;-]+(?:; Back [\d,-]+)?)\]\.(?:jpg|png)$/i.exec(name)?.[1];
}
