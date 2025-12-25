import { TweetCard } from './TweetCard';

interface Tweet {
  id: string;
  author: {
    username: string;
    displayName: string;
    avatarUrl?: string;
    verified: boolean;
  };
  content: {
    text: string;
  };
  metadata: {
    createdAt: Date;
    likeCount: number;
    retweetCount: number;
    replyCount: number;
    viewCount?: number;
  };
  media: Array<{
    type: 'photo' | 'video' | 'gif';
    url: string;
  }>;
}

interface QuoteChainProps {
  tweets: Tweet[];
}

export function QuoteChain({ tweets }: QuoteChainProps) {
  if (!tweets || tweets.length === 0) {
    return null;
  }

  const [current, ...rest] = tweets;

  return (
    <div className="rounded-lg border bg-card p-4">
      <TweetCard tweet={current} compact />

      {rest.length > 0 && (
        <div className="mt-3 ml-4 border-l-2 border-primary/30 pl-4">
          <QuoteChain tweets={rest} />
        </div>
      )}
    </div>
  );
}
