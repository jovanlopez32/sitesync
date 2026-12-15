import readline from 'node:readline/promises';

// Pregunta sí/no en la terminal. Enter vacío = la opción por defecto.
// Si no hay terminal interactiva (por ejemplo en un script), usa el default.
export async function confirm(
  question: string,
  { defaultYes = true }: { defaultYes?: boolean } = {},
): Promise<boolean> {
  const hint = defaultYes ? '(Y/n)' : '(y/N)';

  if (!process.stdin.isTTY) {
    console.log(`${question} ${hint} -> ${defaultYes ? 'Y' : 'N'} (no interactive terminal)`);
    return defaultYes;
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    while (true) {
      const answer = (await rl.question(`${question} ${hint} `)).trim().toLowerCase();
      if (answer === '') return defaultYes;
      if (['y', 'yes', 's', 'si', 'sí'].includes(answer)) return true;
      if (['n', 'no'].includes(answer)) return false;
      console.log('Please answer Y (yes) or N (no).');
    }
  } finally {
    rl.close();
  }
}
