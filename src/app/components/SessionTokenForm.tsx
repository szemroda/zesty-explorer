import { ChevronRight, ExternalLink, Eye, EyeOff, LoaderCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { deploymentLabels, type Deployment, type InstanceZuid } from '../../domain';
import { useFieldProblem } from '../hooks/useFieldProblem';
import { Button } from './ui/button';
import { Card } from './ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible';
import { Field, FieldDescription, FieldLabel } from './ui/field';
import { Input } from './ui/input';
import { ToggleGroup, ToggleGroupItem } from './ui/toggle-group';

/**
 * Each deployment's session cookie, and a Zesty page that sends signed-out users to sign in first.
 * Every page sees the cookie because Zesty sets it on `.zesty.io`.
 */
const tokenSources: Readonly<
  Record<Deployment, { readonly cookie: string; readonly signInUrl: string }>
> = {
  production: { cookie: 'APP_SID', signInUrl: 'https://www.zesty.io/instances/' },
  stage: { cookie: 'STAGE_APP_SID', signInUrl: 'https://accounts.stage.zesty.io/instances' },
  development: { cookie: 'DEV_APP_SID', signInUrl: 'https://accounts.dev.zesty.io/instances' },
};
const deployments: readonly Deployment[] = ['production', 'stage', 'development'];

interface SessionTokenFormProps {
  readonly deployment: Deployment;
  readonly savedToken: string;
  readonly rejected: boolean;
  /** Zesty is being asked whether it accepts the submitted token. */
  readonly checking: boolean;
  /** The user asked to replace a working token, rather than being asked for one. */
  readonly changing?: boolean;
  readonly instance: InstanceZuid | undefined;
  readonly onDeploymentChange: ((deployment: Deployment) => void) | undefined;
  readonly onSubmit: (token: string) => void;
  readonly onBack: (() => void) | undefined;
}

export function SessionTokenForm({
  deployment,
  savedToken,
  rejected,
  checking,
  changing = false,
  instance,
  onDeploymentChange,
  onSubmit,
  onBack,
}: SessionTokenFormProps) {
  const [draft, setDraft] = useState(savedToken);
  const [draftSource, setDraftSource] = useState({ deployment, savedToken });
  const [helpOpen, setHelpOpen] = useState(!savedToken || rejected);
  const [showToken, setShowToken] = useState(false);
  const tokenInput = useRef<HTMLInputElement>(null);
  const problem = useFieldProblem({ 'session-token': tokenInput });
  if (deployment !== draftSource.deployment) {
    setDraftSource({ deployment, savedToken });
    if (!draft || draft === draftSource.savedToken) setDraft(savedToken);
    setShowToken(false);
    setHelpOpen(!savedToken);
    problem.clear();
  }
  const [wasRejected, setWasRejected] = useState(rejected);
  if (rejected !== wasRejected) {
    setWasRejected(rejected);
    if (rejected) {
      // The alert points at the steps.
      setHelpOpen(true);
      setShowToken(false);
    }
  }
  const focusToken = () => {
    tokenInput.current?.focus();
    tokenInput.current?.select();
  };
  // A token to replace stays in the field, selected, so a paste replaces it.
  const replaces = rejected || (changing && Boolean(savedToken));
  useEffect(() => {
    if (!replaces) return;
    tokenInput.current?.focus();
    tokenInput.current?.select();
  }, [replaces, rejected, savedToken]);
  const label = deploymentLabels[deployment];
  const { cookie, signInUrl } = tokenSources[deployment];

  return (
    <Card className="mx-auto my-[clamp(0rem,calc(30vh-200px),4.5rem)] w-full max-w-xl py-0">
      <form
        className="grid gap-4 p-6"
        aria-labelledby="start-title"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (checking) return;
          const token = draft.trim();
          if (!token) {
            problem.report('session-token', `Enter the ${label} session token.`);
            return;
          }
          onSubmit(token);
        }}
      >
        <div className="grid gap-1">
          <h2 className="text-xl font-semibold" id="start-title">
            {rejected
              ? 'Replace your session token'
              : changing
                ? 'Change session token'
                : instance
                  ? `Enter your ${label} session token`
                  : 'Connect to Zesty'}
          </h2>
          {rejected ? null : (
            <p className="text-muted-foreground text-sm">
              {instance
                ? `Paste a session token that can read ${instance}.`
                : 'Paste your session token from Zesty to browse your instances.'}
            </p>
          )}
        </div>
        {rejected ? (
          <p
            role="alert"
            className="border-destructive/40 bg-destructive/10 text-destructive rounded-md border p-3 text-sm"
          >
            Zesty rejected the {label} session token. Copy a fresh {cookie} cookie using the steps
            below.
            {onDeploymentChange
              ? " If you copied another deployment's cookie, choose that deployment."
              : ''}
          </p>
        ) : null}
        {onDeploymentChange ? (
          <Field>
            <FieldLabel>Zesty deployment</FieldLabel>
            <ToggleGroup<Deployment>
              className="justify-self-start"
              aria-label="Zesty deployment"
              disabled={checking}
              value={[deployment]}
              onValueChange={(values) => {
                const next = values[0];
                if (next) onDeploymentChange(next);
              }}
            >
              {deployments.map((value) => (
                <ToggleGroupItem key={value} value={value}>
                  {deploymentLabels[value]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </Field>
        ) : (
          <p className="text-muted-foreground text-sm">
            {instance} is on the {label} deployment.
          </p>
        )}
        <Field error={problem.messageFor('session-token')}>
          <FieldLabel>Zesty session token</FieldLabel>
          <div className="relative">
            <Input
              ref={tokenInput}
              autoFocus
              className="pr-10"
              type={showToken ? 'text' : 'password'}
              value={draft}
              autoComplete="off"
              readOnly={checking}
              onChange={(event) => {
                setDraft(event.target.value);
                problem.clear('session-token');
              }}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="absolute top-1 right-1 size-7"
              aria-label={showToken ? 'Hide session token' : 'Reveal session token'}
              onClick={() => setShowToken((visible) => !visible)}
            >
              {showToken ? <EyeOff size={16} /> : <Eye size={16} />}
            </Button>
          </div>
          <FieldDescription>
            Uses your Zesty permissions. Kept in this browser tab only and left out of view links.
          </FieldDescription>
        </Field>
        <div className="flex flex-wrap justify-end gap-2">
          {onBack ? (
            <Button variant="outline" type="button" onClick={onBack}>
              Back
            </Button>
          ) : null}
          {/* Keeps its width and focus while it checks. */}
          <Button type="submit" className="min-w-28" disabled={checking} focusableWhenDisabled>
            {checking ? (
              <>
                <LoaderCircle className="animate-spin" aria-hidden="true" /> Checking…
              </>
            ) : (
              'Continue'
            )}
          </Button>
          <span className="sr-only" role="status">
            {checking ? 'Checking the session token' : ''}
          </span>
        </div>
        <Collapsible
          className="border-border -mx-6 border-t px-6 pt-4"
          open={helpOpen}
          onOpenChange={setHelpOpen}
        >
          <CollapsibleTrigger className="group text-muted-foreground hover:text-foreground focus-visible:ring-ring/45 -mx-1 inline-flex items-center gap-1 rounded-sm px-1 text-left text-sm font-medium outline-none focus-visible:ring-2">
            <ChevronRight
              size={14}
              aria-hidden
              className="transition-transform duration-150 group-data-[panel-open]:rotate-90 motion-reduce:transition-none"
            />
            How to find the token
          </CollapsibleTrigger>
          <CollapsibleContent className="text-muted-foreground pt-2 text-sm leading-relaxed">
            <ol className="list-decimal space-y-1.5 pl-5 marker:text-xs">
              <li>
                <a
                  className="text-foreground focus-visible:ring-ring/45 inline-flex items-center gap-1 rounded-sm font-medium underline underline-offset-4 outline-none focus-visible:ring-2"
                  href={signInUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => {
                    // Coming back from Zesty lands in the token field, ready to paste.
                    window.addEventListener('focus', focusToken, { once: true });
                  }}
                >
                  Open your {label} Zesty instances
                  <ExternalLink size={12} aria-hidden />
                </a>{' '}
                in a new tab and sign in if Zesty asks.
              </li>
              <li>Open Chrome or Edge Developer Tools with F12, or Cmd+Option+I on macOS.</li>
              <li>Go to Application → Cookies and select the Zesty site.</li>
              <li>
                Type{' '}
                <code className="bg-muted text-foreground rounded px-1 py-0.5 font-mono text-xs">
                  {cookie}
                </code>{' '}
                in the filter box and select its row.
              </li>
              <li>
                Copy the whole value under Cookie Value, as the table can cut it short, and paste it
                above.
              </li>
            </ol>
          </CollapsibleContent>
        </Collapsible>
      </form>
    </Card>
  );
}
