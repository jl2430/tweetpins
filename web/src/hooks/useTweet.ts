import { useQuery } from '@tanstack/react-query';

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

interface TweetDetail {
  tweet: Tweet;
  quotedTweet?: Tweet;
}

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001';

export function useTweetDetail(tweetId: string) {
  return useQuery<TweetDetail>({
    queryKey: ['tweet', tweetId],
    queryFn: async () => {
      const response = await fetch(`${API_BASE_URL}/api/tweets/${tweetId}`);

      if (!response.ok) {
        throw new Error('Failed to fetch tweet detail');
      }

      const data = await response.json();

      // Convert date strings to Date objects
      if (data.tweet) {
        data.tweet.metadata.createdAt = new Date(data.tweet.metadata.createdAt);
      }
      if (data.quotedTweet) {
        data.quotedTweet.metadata.createdAt = new Date(data.quotedTweet.metadata.createdAt);
      }

      return data;
    },
    enabled: !!tweetId,
  });
}
