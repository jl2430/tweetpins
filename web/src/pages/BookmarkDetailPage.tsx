import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useBookmarkDetail } from '../hooks/useBookmarks';
import { TweetCard } from '../components/tweets/TweetCard';
import { TweetThread } from '../components/tweets/TweetThread';
import { QuoteChain } from '../components/tweets/QuoteChain';
import { Button } from '../components/ui/button';
import { Skeleton } from '../components/ui/skeleton';

export default function BookmarkDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { data, isLoading, error } = useBookmarkDetail(id!);

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-48" />
        <div className="space-y-4">
          <Skeleton className="h-64 w-full rounded-xl" />
          <Skeleton className="h-48 w-full rounded-xl" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="space-y-6">
        <Button variant="outline" onClick={() => navigate('/')} className="shadow-sm hover:shadow-md">
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back to bookmarks
        </Button>
        <div className="rounded-lg border border-destructive bg-destructive/10 p-8 text-center">
          <h3 className="font-semibold text-destructive mb-2">Bookmark not found</h3>
          <p className="text-sm text-muted-foreground">
            {error instanceof Error ? error.message : 'The bookmark you are looking for does not exist.'}
          </p>
        </div>
      </div>
    );
  }

  const { bookmark, mainTweet, replyToTweet, quotedTweets, threadTweets } = data;

  // Check if this is a reply but parent tweet is unavailable
  const isReplyWithoutParent = mainTweet.relationships?.isReply && !replyToTweet;
  const replyToUsername = mainTweet.relationships?.replyToUsername;
  const parentError = bookmark?.errors?.find((e: string) => e.includes('Parent tweet'));

  return (
    <div className="space-y-6 max-w-3xl mx-auto">
      <Button variant="outline" onClick={() => navigate('/')} className="shadow-sm hover:shadow-md">
        <ArrowLeft className="h-4 w-4 mr-2" />
        Back to bookmarks
      </Button>

      {/* Reply Context - Show the tweet being replied to */}
      {replyToTweet && (
        <div className="space-y-3">
          <h2 className="text-lg font-semibold">Replying to</h2>
          <div className="rounded-xl border bg-muted/30 p-6">
            <TweetCard tweet={replyToTweet} />
          </div>
        </div>
      )}

      {/* Reply Context - Parent tweet unavailable */}
      {isReplyWithoutParent && (
        <div className="space-y-3">
          <h2 className="text-lg font-semibold">
            Replying to {replyToUsername ? `@${replyToUsername}` : 'another tweet'}
          </h2>
          <div className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-4 text-sm text-amber-700 dark:text-amber-400">
            Original tweet is unavailable (deleted or protected)
          </div>
        </div>
      )}

      {/* Main Tweet */}
      <div className="rounded-xl border bg-card p-6">
        <TweetCard
          tweet={mainTweet}
          quotedTweet={quotedTweets && quotedTweets.length === 1 ? quotedTweets[0] : undefined}
        />
      </div>

      {/* Quote Chain - Show when there are multiple quoted tweets */}
      {quotedTweets && quotedTweets.length > 1 && (
        <div className="space-y-3">
          <h2 className="text-lg font-semibold">
            Quote Chain ({quotedTweets.length} levels)
          </h2>
          <QuoteChain tweets={quotedTweets} />
        </div>
      )}

      {/* Conversation Thread */}
      {threadTweets && threadTweets.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-lg font-semibold">
            Conversation Thread ({threadTweets.length})
          </h2>
          <TweetThread tweets={threadTweets} />
        </div>
      )}

      {/* Empty state if no related content (but not for replies with unavailable parent) */}
      {!replyToTweet &&
       !isReplyWithoutParent &&
       (!quotedTweets || quotedTweets.length === 0) &&
       (!threadTweets || threadTweets.length === 0) && (
        <div className="rounded-lg border bg-muted/50 p-6 text-center text-sm text-muted-foreground">
          This is a standalone tweet with no conversation thread.
        </div>
      )}
    </div>
  );
}
