import { useNavigate } from 'react-router-dom';
import { Heart, Repeat2, MessageCircle, Eye, BadgeCheck } from 'lucide-react';
import { Card, CardContent, CardFooter, CardHeader } from '../ui/card';
import { Avatar, AvatarFallback, AvatarImage } from '../ui/avatar';
import { Badge } from '../ui/badge';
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
  relationships: {
    quotedTweetId?: string;
    conversationId?: string;
  };
}

interface Bookmark {
  id: string;
  bookmarkedAt: Date;
  relatedTweetIds: string[];
}

interface BookmarkCardProps {
  bookmark: Bookmark;
  mainTweet: Tweet;
}

export function BookmarkCard({ bookmark, mainTweet }: BookmarkCardProps) {
  const navigate = useNavigate();

  const hasRelatedContent =
    mainTweet.relationships.quotedTweetId ||
    (bookmark.relatedTweetIds && bookmark.relatedTweetIds.length > 0);

  return (
    <Card
      className="cursor-pointer transition-shadow hover:shadow-lg"
      onClick={() => navigate(`/bookmarks/${mainTweet.id}`)}
    >
      <CardHeader className="pb-3">
        <div className="flex items-start gap-3">
          <Avatar>
            <AvatarImage src={mainTweet.author.avatarUrl} alt={mainTweet.author.displayName} />
            <AvatarFallback>
              {mainTweet.author.displayName.substring(0, 2).toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1">
              <p className="font-semibold text-sm truncate">
                {mainTweet.author.displayName}
              </p>
              {mainTweet.author.verified && (
                <BadgeCheck className="h-4 w-4 text-blue-500 flex-shrink-0" />
              )}
            </div>
            <p className="text-sm text-muted-foreground truncate">
              @{mainTweet.author.username}
            </p>
          </div>
        </div>
      </CardHeader>

      <CardContent className="pb-3">
        <p className="text-sm leading-relaxed line-clamp-3">
          {mainTweet.content.text}
        </p>

        {mainTweet.media && mainTweet.media.length > 0 && (
          <div className="mt-3 grid grid-cols-2 gap-2">
            {mainTweet.media.slice(0, 4).map((media, idx) => (
              <div key={idx} className="relative aspect-video rounded-md overflow-hidden bg-muted">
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

        <div className="mt-3 flex items-center gap-4 text-sm text-muted-foreground">
          <div className="flex items-center gap-1">
            <Heart className="h-4 w-4" />
            <span>{formatNumber(mainTweet.metadata.likeCount)}</span>
          </div>
          <div className="flex items-center gap-1">
            <Repeat2 className="h-4 w-4" />
            <span>{formatNumber(mainTweet.metadata.retweetCount)}</span>
          </div>
          <div className="flex items-center gap-1">
            <MessageCircle className="h-4 w-4" />
            <span>{formatNumber(mainTweet.metadata.replyCount)}</span>
          </div>
          {mainTweet.metadata.viewCount && (
            <div className="flex items-center gap-1">
              <Eye className="h-4 w-4" />
              <span>{formatNumber(mainTweet.metadata.viewCount)}</span>
            </div>
          )}
        </div>
      </CardContent>

      <CardFooter className="text-xs text-muted-foreground pt-0 pb-4 flex items-center justify-between">
        <span>Bookmarked {formatDate(bookmark.bookmarkedAt)}</span>
        {hasRelatedContent && (
          <Badge variant="secondary" className="text-xs">
            Has thread
          </Badge>
        )}
      </CardFooter>
    </Card>
  );
}
