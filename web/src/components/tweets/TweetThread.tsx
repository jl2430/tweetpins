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

interface TweetThreadProps {
  tweets: Tweet[];
}

export function TweetThread({ tweets }: TweetThreadProps) {
  if (!tweets || tweets.length === 0) {
    return null;
  }

  // Sort tweets by creation date
  const sortedTweets = [...tweets].sort(
    (a, b) => new Date(a.metadata.createdAt).getTime() - new Date(b.metadata.createdAt).getTime()
  );

  return (
    <div className="space-y-4">
      {sortedTweets.map((tweet, idx) => (
        <div key={tweet.id} className="relative">
          {idx > 0 && (
            <div className="absolute left-5 -top-4 bottom-0 w-0.5 bg-border" />
          )}
          <div className="relative bg-card rounded-lg border p-4">
            {idx > 0 && (
              <div className="absolute left-5 -top-4 h-4 w-4 rounded-full bg-primary" />
            )}
            <TweetCard tweet={tweet} />
          </div>
        </div>
      ))}
    </div>
  );
}
