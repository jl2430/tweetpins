import { Heart, Repeat2, MessageCircle, Eye, BadgeCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Avatar, AvatarFallback, AvatarImage } from '../ui/avatar';
import { formatNumber, formatDate } from '../../lib/utils';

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

interface TweetCardProps {
  tweet: Tweet;
  compact?: boolean;
  quotedTweet?: Tweet;
}

export function TweetCard({ tweet, compact = false, quotedTweet }: TweetCardProps) {
  const navigate = useNavigate();

  return (
    <div className={`space-y-3 ${compact ? 'text-sm' : ''}`}>
      <div className="flex items-start gap-3">
        <Avatar className={compact ? 'h-8 w-8' : 'h-10 w-10'}>
          <AvatarImage src={tweet.author.avatarUrl} alt={tweet.author.displayName} />
          <AvatarFallback>
            {tweet.author.displayName.substring(0, 2).toUpperCase()}
          </AvatarFallback>
        </Avatar>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1 flex-wrap">
            <p className={`font-semibold ${compact ? 'text-sm' : ''}`}>
              {tweet.author.displayName}
            </p>
            {tweet.author.verified && (
              <BadgeCheck className="h-4 w-4 text-blue-500 flex-shrink-0" />
            )}
            <span className="text-muted-foreground">·</span>
            <span className="text-muted-foreground text-sm">
              @{tweet.author.username}
            </span>
            <span className="text-muted-foreground">·</span>
            <span className="text-muted-foreground text-sm">
              {formatDate(tweet.metadata.createdAt)}
            </span>
          </div>

          <p className={`mt-2 leading-relaxed whitespace-pre-wrap ${compact ? 'text-sm' : ''}`}>
            {tweet.content.text}
          </p>

          {/* Quoted Tweet - Embedded */}
          {quotedTweet && (
            <div
              className="mt-3 border border-border rounded-xl p-3 hover:bg-muted/50 transition-colors cursor-pointer"
              onClick={() => navigate(`/tweets/${quotedTweet.id}`)}
            >
              <div className="flex items-start gap-2">
                <Avatar className="h-6 w-6">
                  <AvatarImage src={quotedTweet.author.avatarUrl} alt={quotedTweet.author.displayName} />
                  <AvatarFallback className="text-xs">
                    {quotedTweet.author.displayName.substring(0, 2).toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1 flex-wrap">
                    <p className="font-semibold text-sm">
                      {quotedTweet.author.displayName}
                    </p>
                    {quotedTweet.author.verified && (
                      <BadgeCheck className="h-3 w-3 text-blue-500 flex-shrink-0" />
                    )}
                    <span className="text-muted-foreground text-xs">
                      @{quotedTweet.author.username}
                    </span>
                    <span className="text-muted-foreground">·</span>
                    <span className="text-muted-foreground text-xs">
                      {formatDate(quotedTweet.metadata.createdAt)}
                    </span>
                  </div>
                  <p className="mt-1 text-sm leading-relaxed whitespace-pre-wrap line-clamp-3">
                    {quotedTweet.content.text}
                  </p>
                  {quotedTweet.media && quotedTweet.media.length > 0 && (
                    <div className="mt-2 rounded-lg overflow-hidden">
                      <img
                        src={quotedTweet.media[0].url}
                        alt=""
                        className="w-full aspect-video object-cover"
                        loading="lazy"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {tweet.media && tweet.media.length > 0 && (
            <div className={`mt-3 grid gap-2 ${
              tweet.media.length === 1 ? 'grid-cols-1' :
              tweet.media.length === 2 ? 'grid-cols-2' :
              'grid-cols-2'
            }`}>
              {tweet.media.map((media, idx) => (
                <div
                  key={idx}
                  className={`relative rounded-lg overflow-hidden bg-muted ${
                    tweet.media.length === 1 ? 'aspect-video' : 'aspect-square'
                  }`}
                >
                  <img
                    src={media.url}
                    alt=""
                    className="object-cover w-full h-full"
                    loading="lazy"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                  {media.type === 'video' && (
                    <div className="absolute inset-0 flex items-center justify-center bg-black/30">
                      <div className="w-12 h-12 rounded-full bg-white/90 flex items-center justify-center">
                        <div className="w-0 h-0 border-l-8 border-l-black border-y-6 border-y-transparent ml-1" />
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className={`mt-3 flex items-center gap-6 text-muted-foreground ${compact ? 'text-xs' : 'text-sm'}`}>
            <div className="flex items-center gap-1">
              <Heart className="h-4 w-4" />
              <span>{formatNumber(tweet.metadata.likeCount)}</span>
            </div>
            <div className="flex items-center gap-1">
              <Repeat2 className="h-4 w-4" />
              <span>{formatNumber(tweet.metadata.retweetCount)}</span>
            </div>
            <div className="flex items-center gap-1">
              <MessageCircle className="h-4 w-4" />
              <span>{formatNumber(tweet.metadata.replyCount)}</span>
            </div>
            {tweet.metadata.viewCount && (
              <div className="flex items-center gap-1">
                <Eye className="h-4 w-4" />
                <span>{formatNumber(tweet.metadata.viewCount)}</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
