// The inner loop of the motion reader's filters, compiled to WebAssembly by scripts/build_kernel.sh.

// Add weight times source to output, over a square of side columns in grids wide columns across.
// Both pointers are at the square's first cell. Rows are done four cells at a time, so up to three
// cells past the square's end are written too.
export function addTap(output: usize, source: usize, weight: f32, wide: i32, side: i32): void {
  const factor = f32x4.splat(weight);
  for (let row = 0; row < side; row += 1) {
    for (let aside = 0; aside < side; aside += 4) {
      const at = <usize>((row * wide + aside) << 2);
      const added = f32x4.mul(factor, v128.load(source + at));
      v128.store(output + at, f32x4.add(v128.load(output + at), added));
    }
  }
}
