import { ChatMessage as ChatMessageType } from '@/types/chat';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Bot, Sparkles, User, Code, Loader2 } from 'lucide-react';
import { format } from 'date-fns';
import { useEffect, useState } from 'react';

interface ChatMessageProps {
  message: ChatMessageType;
  // True for the progress step that is running right now (e.g. "Generating
  // your infrastructure configuration..."). It gets a live animation; once
  // the next step starts, it renders as a normal, finished message.
  inProgress?: boolean;
}

// Seconds since the step started, updated every second while it runs.
const useElapsedSeconds = (since: Date, active: boolean) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [active]);
  return Math.max(0, Math.floor((now - new Date(since).getTime()) / 1000));
};

const AnimatedDots = () => (
  <span className="inline-flex gap-0.5 ml-1 align-middle" aria-hidden="true">
    {[0, 150, 300].map((delay) => (
      <span
        key={delay}
        className="h-1 w-1 rounded-full bg-purple-500 motion-safe:animate-bounce"
        style={{ animationDelay: `${delay}ms` }}
      />
    ))}
  </span>
);

const ChatMessage = ({ message, inProgress = false }: ChatMessageProps) => {
  const isUser = message.role === 'user';
  const isSystem = message.role === 'system';
  const elapsed = useElapsedSeconds(message.timestamp, inProgress);
  // The step text ends with "..."; while running, animated dots replace it.
  const text = inProgress ? message.content.replace(/\.{3}$|…$/, '') : message.content;

  const formatTime = (date: Date) => {
    return format(date, 'h:mm a');
  };

  const getAvatarIcon = () => {
    if (inProgress) return <Loader2 className="h-4 w-4 motion-safe:animate-spin" />;
    if (isUser) return <User className="h-4 w-4" />;
    if (isSystem) return <Bot className="h-4 w-4" />;
    return <Sparkles className="h-4 w-4" />;
  };

  const getAvatarBg = () => {
    if (isUser) return 'bg-blue-600';
    if (isSystem) return 'bg-purple-600';
    return 'bg-green-600';
  };

  return (
    <div className={`mb-4 flex ${isUser ? 'justify-end' : 'justify-start'}`}>
      <div className={`max-w-[80%] flex gap-3 ${isUser ? 'flex-row-reverse' : 'flex-row'}`}>
        {/* Avatar */}
        <Avatar className={`h-8 w-8 ${getAvatarBg()}`}>
          <AvatarFallback className={`${getAvatarBg()} text-white`}>
            {getAvatarIcon()}
          </AvatarFallback>
        </Avatar>

        {/* Message Content */}
        <div className="flex flex-col gap-1">
          <Card
            className={`${
              isUser
                ? 'bg-blue-600 text-white border-blue-600'
                : isSystem
                ? `bg-purple-50 border-purple-200 ${inProgress ? 'ring-2 ring-purple-300' : ''}`
                : 'bg-white border-gray-200'
            }`}
          >
            <CardContent className="p-4" aria-live={inProgress ? 'polite' : undefined}>
              {/* Message text */}
              <p className={`text-sm whitespace-pre-wrap ${isUser ? 'text-white' : 'text-gray-900'}`}>
                {text}
                {inProgress && <AnimatedDots />}
              </p>

              {/* Live progress for the running step */}
              {inProgress && (
                <div className="mt-3 space-y-1">
                  <div className="h-1 w-full overflow-hidden rounded-full bg-purple-100">
                    <div className="h-full w-2/5 rounded-full bg-purple-500 motion-safe:animate-progress-indeterminate" />
                  </div>
                  <p className="text-xs text-purple-700">{elapsed}s</p>
                </div>
              )}

              {/* Show selected services for user messages */}
              {isUser && message.selectedServices && message.selectedServices.length > 0 && (
                <div className="mt-2 flex gap-1 flex-wrap">
                  {message.selectedServices.map((service) => (
                    <Badge
                      key={service}
                      variant="secondary"
                      className="text-xs bg-blue-500 text-white border-blue-400"
                    >
                      {service}
                    </Badge>
                  ))}
                </div>
              )}

              {/* Show code indicator for assistant messages with artifacts */}
              {!isUser && message.artifacts && (
                <div className="mt-3 pt-3 border-t border-gray-200">
                  <div className="flex items-center gap-2 text-xs text-gray-500">
                    <Code className="h-3 w-3" />
                    <span>Generated infrastructure code →</span>
                  </div>
                </div>
              )}

            </CardContent>
          </Card>

          {/* Timestamp */}
          <p className={`text-xs text-gray-400 ${isUser ? 'text-right' : 'text-left'} px-1`}>
            {formatTime(message.timestamp)}
          </p>
        </div>
      </div>
    </div>
  );
};

export default ChatMessage;
