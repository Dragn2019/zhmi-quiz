// Synthetic data only. Private question sets are supplied at runtime.
export const sample = {
  rounds: Array.from({ length: 2 }, (_, round) =>
    Array.from({ length: 4 }, (_, row) => ({
      title: 'Тема ' + (row + 1),
      items: Array.from({ length: 5 }, (_, col) => {
        const pos = row * 5 + col;
        return {
          kind: pos === 8 || pos === 16 ? 'cat' : pos === 12 ? 'auction' : 'normal',
          q: 'Сколько будет ' + (round + 1) + ' + ' + pos + '?',
          a: 'Ответ — ' + (round + 1 + pos)
        };
      })
    }))),
  final: { title: 'Финал', q: 'Сколько будет 6 × 7?', a: '42' }
};
