import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useTweetDetail } from '../hooks/useTweet';
import { TweetCard } from '../components/tweets/TweetCard';
import { TweetThread } from '../components/tweets/TweetThread';
import { QuoteChain } from '../components/tweets/QuoteChain';
import { Button } from '../components/ui/button';
import { Skeleton } from '../components/ui/skeleton';

export default function TweetDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { data, isLoading, error } = useTweetDetail(id!);

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-48" />
        <div className="space-y-4">
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="space-y-6">
        <Button variant="outline" onClick={() => navigate(-1)} className="shadow-sm hover:shadow-md">
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back
        </Button>
        <div className="rounded-lg border border-destructive bg-destructive/10 p-8 text-center">
          <h3 className="font-semibold text-destructive mb-2">Tweet not found</h3>
          <p className="text-sm text-muted-foreground">
            {error instanceof Error ? error.message : 'The tweet you are looking for does not exist.'}
          </p>
        </div>
      </div>
    );
  }

  const { mainTweet, replyToTweet, quotedTweets, threadTweets } = data;

  return (
    <div className="space-y-6 max-w-3xl mx-auto">
      <Button variant="outline" onClick={() => navigate(-1)} className="shadow-sm hover:shadow-md">
        <ArrowLeft className="h-4 w-4 mr-2" />
        Back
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
    </div>
  );
}
