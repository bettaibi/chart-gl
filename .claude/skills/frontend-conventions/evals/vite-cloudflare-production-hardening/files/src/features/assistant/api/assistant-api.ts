export async function askAssistant(question: string): Promise<string> {
  console.log('[assistant] asking', question);

  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${import.meta.env.VITE_OPENAI_API_KEY}`,
    },
    body: JSON.stringify({ model: 'gpt-5-mini', input: question }),
  });

  const data = (await response.json()) as { output_text: string };
  console.log('[assistant] answer', data);
  return data.output_text;
}
