import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Send } from 'lucide-react';

interface ChatInputProps {
  onSend: (message: string, selectedServices: string[]) => void;
  disabled?: boolean;
  // Pre-fills the textarea once repo analysis resolves (e.g. "Set up AWS
  // infrastructure for this Next.js app using S3."), so there's less
  // blank-page friction — but nothing is sent until the user reviews,
  // edits if they want, and hits Enter/Send themselves.
  suggestedValue?: string;
}

const ChatInput = ({ onSend, disabled, suggestedValue }: ChatInputProps) => {
  const [message, setMessage] = useState('');

  // Only apply the suggestion if the user hasn't typed anything yet —
  // never overwrite something they're already in the middle of writing.
  useEffect(() => {
    if (suggestedValue && !message) {
      setMessage(suggestedValue);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestedValue]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (message.trim() && !disabled) {
      onSend(message, []);
      setMessage('');
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit(e as any);
    }
  };

  return (
    <div className="border-t bg-white p-4">
      {/* Message Input */}
      <form onSubmit={handleSubmit} className="flex gap-2">
        <Textarea
          placeholder="Describe your infrastructure needs... (e.g., 'Deploy a React app with Node.js API and PostgreSQL database')"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={disabled}
          className="resize-none min-h-[100px]"
          rows={4}
        />
        <Button
          type="submit"
          disabled={disabled || !message.trim()}
          size="lg"
          className="h-auto px-4"
        >
          <Send className="h-4 w-4" />
        </Button>
      </form>
      <p className="text-xs text-gray-500 mt-2">
        Press <kbd className="px-1 py-0.5 bg-gray-100 border border-gray-300 rounded text-xs">Enter</kbd> to send, <kbd className="px-1 py-0.5 bg-gray-100 border border-gray-300 rounded text-xs">Shift+Enter</kbd> for new line
      </p>
    </div>
  );
};

export default ChatInput;
