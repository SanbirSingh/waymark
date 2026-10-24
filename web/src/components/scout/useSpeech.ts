import { useSpeechInput } from '../../hooks/useSpeechInput';

export interface Speech {
  supported: boolean;
  listening: boolean;
  interim: string;
  toggle: () => void;
}

/** Scout's voice input: a thin wrapper over the shared useSpeechInput hook (en-CA, plain-language errors). */
export function useSpeech(onText: (text: string) => void, onError?: (message: string) => void): Speech {
  const speech = useSpeechInput({ onFinal: onText, onError });
  return {
    supported: speech.availability !== 'unsupported',
    listening: speech.listening,
    interim: speech.interim,
    toggle: speech.toggle,
  };
}
