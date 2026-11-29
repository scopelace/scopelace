import { describe, expect, it } from 'vitest';
import { modelSizeB, outweighedIdeas } from '../src/lib/model-catalog';

describe('model size', () => {
  it('reads the size from the name', () => {
    expect(modelSizeB('qwen3:8b')).toBe(8);
    expect(modelSizeB('qwen3-coder:30b')).toBe(30);
    expect(modelSizeB('llama3.2:3b-instruct-q4_K_M')).toBe(3);
    expect(modelSizeB('gemma3:270m')).toBe(0.27);
    expect(modelSizeB('mistral')).toBeNull();
    expect(modelSizeB(null)).toBeNull();
  });

  it('hides a small model only where a bigger one left ideas, never tools', () => {
    const ideas = [
      { id: '1', endpointId: 'a', source: 'ai', model: 'qwen3:8b' },
      { id: '2', endpointId: 'a', source: 'ai', model: 'qwen3-coder:30b' },
      { id: '3', endpointId: 'b', source: 'ai', model: 'qwen3:8b' },
      { id: '4', endpointId: 'a', source: 'tool', model: 'nuclei:cors-1b' },
      { id: '5', endpointId: 'a', source: 'ai', model: 'mistral' },
    ];
    expect([...outweighedIdeas(ideas)]).toEqual(['1']);
  });
});
