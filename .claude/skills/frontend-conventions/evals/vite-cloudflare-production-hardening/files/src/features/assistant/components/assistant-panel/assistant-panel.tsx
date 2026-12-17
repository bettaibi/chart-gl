import { Button, Input } from 'dandy-ui';
import { useState } from 'react';

import { askAssistant } from '../../api/assistant-api';

export function AssistantPanel() {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');

  const handleAsk = async () => {
    setAnswer(await askAssistant(question));
  };

  return (
    <section className="flex flex-col gap-3">
      <Input value={question} onChange={(event) => setQuestion(event.target.value)} />
      <Button onClick={handleAsk}>Ask</Button>
      <p>{answer}</p>
    </section>
  );
}
