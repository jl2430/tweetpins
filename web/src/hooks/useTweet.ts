import { useQuery } from '@tanstack/react-query';
import { bookmarksApi } from '../services/api';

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
  mainTweet: Tweet;
  replyToTweet?: Tweet;
  quotedTweets: Tweet[];
  threadTweets?: Tweet[];
}

export function useTweetDetail(tweetId: string) {
  return useQuery<TweetDetail>({
    queryKey: ['tweet', tweetId],
    queryFn: async () => {
      const data = await bookmarksApi.getById(tweetId);

      // Map API response - now with proper types
      const result: TweetDetail = {
        mainTweet: data.mainTweet,
        replyToTweet: data.replyToTweet,
        quotedTweets: data.quotedTweets || [],
        threadTweets: data.threadTweets,
      };

      // Convert date strings to Date objects
      if (result.mainTweet) {
        result.mainTweet.metadata.createdAt = new Date(result.mainTweet.metadata.createdAt);
      }
      if (result.replyToTweet) {
        result.replyToTweet.metadata.createdAt = new Date(result.replyToTweet.metadata.createdAt);
      }
      if (result.quotedTweets) {
        result.quotedTweets.forEach(t => {
          t.metadata.createdAt = new Date(t.metadata.createdAt);
        });
      }
      if (result.threadTweets) {
        result.threadTweets.forEach(t => {
          t.metadata.createdAt = new Date(t.metadata.createdAt);
        });
      }

      return result;
    },
    enabled: !!tweetId,
  });
}
