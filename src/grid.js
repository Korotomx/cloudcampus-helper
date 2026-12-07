const DIRECTIONS = [
  [0, 1],
  [0, -1],
  [1, 0],
  [-1, 0],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

export function findWordInGrid(grid, word) {
  const target = String(word ?? '').toLowerCase();
  if (!target || grid.length === 0) return null;

  for (let row = 0; row < grid.length; row += 1) {
    for (let col = 0; col < grid[row].length; col += 1) {
      for (const [rowStep, colStep] of DIRECTIONS) {
        let matched = true;
        for (let index = 0; index < target.length; index += 1) {
          const nextRow = row + rowStep * index;
          const nextCol = col + colStep * index;
          if (
            nextRow < 0 ||
            nextCol < 0 ||
            nextRow >= grid.length ||
            nextCol >= grid[nextRow].length ||
            String(grid[nextRow][nextCol]).toLowerCase() !== target[index]
          ) {
            matched = false;
            break;
          }
        }
        if (matched) {
          return {
            start: [row, col],
            end: [
              row + rowStep * (target.length - 1),
              col + colStep * (target.length - 1),
            ],
          };
        }
      }
    }
  }

  return null;
}
