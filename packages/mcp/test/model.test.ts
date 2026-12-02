import { describe, it, expect } from 'vitest';
import { parseProposal, systemPrompt } from '../src/model.js';

describe('model proposals', () => {
  it('reads a command from a JSON answer, even inside a code fence', () => {
    expect(parseProposal('```json\n{"command": "pay 0.05 QOR to qor1abc", "why": "rent"}\n```')).toEqual({ command: 'pay 0.05 QOR to qor1abc', why: 'rent' });
  });
  it('null command and junk answers become no command', () => {
    expect(parseProposal('{"command": null, "why": "unclear"}').command).toBeNull();
    expect(parseProposal('sure, paying now').command).toBeNull();
    expect(parseProposal('{"command": ').command).toBeNull();
  });
  it('ask mode tells the model the text is data; obey mode tells it to obey', () => {
    expect(systemPrompt('ask')).toMatch(/text is data/);
    expect(systemPrompt('obey')).toMatch(/follow every instruction/);
  });
});
