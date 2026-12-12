import { dialogStyles } from '@/components/ui/dialogStyles';
import Dialog, { DialogProps } from '@/components/app/global/Dialog.tsx';
import * as React from 'react';
import { useUser } from '@/hooks/useUser.ts';
import { useToast } from '@/hooks/use-toast.ts';
import { useForm } from '@tanstack/react-form';
import { Label } from '@/components/ui/label.tsx';
import { Input } from '@/components/ui/input.tsx';
import { Button } from '@/components/ui/button.tsx';
import DeckPrivacySelector, {
  DeckPrivacy,
} from '@/components/app/decks/components/DeckPrivacySelector.tsx';
import { useCallback, useState } from 'react';
import SignIn from '@/components/app/auth/SignIn.tsx';
import { Textarea } from '@/components/ui/textarea.tsx';
import { Deck } from '../../../../../types/Deck.ts';
import { usePutDeck } from '@/api/decks/usePutDeck.ts';
import FormatSelect from '@/components/app/decks/components/FormatSelect.tsx';
import { useUpdateCardPoolDeck } from '@/api/card-pools/useUpdateCardPoolDeck.ts';
import { publicToVisibilityMap } from '../../../../../shared/types/visibility.ts';

type EditDeckDialogProps = Pick<DialogProps, 'trigger'> & {
  deck: Deck;
  teamEditor?: boolean;
};

const EditDeckDialog: React.FC<EditDeckDialogProps> = ({ trigger, deck, teamEditor }) => {
  const user = useUser();
  const [open, setOpen] = useState(false);
  const { toast } = useToast();
  const putDeckMutation = usePutDeck(deck.id);
  const updateCardPoolDeckMutation = useUpdateCardPoolDeck(deck.cardPoolId, deck.id);
  const pending = putDeckMutation.isPending || updateCardPoolDeckMutation.isPending;

  const form = useForm({
    defaultValues: {
      name: deck.name ?? '',
      description: deck.description ?? '',
      format: deck.format,
      public: (deck.public as DeckPrivacy) ?? 2,
    },
    onSubmit: async ({ value }) => {
      if (deck.cardPoolId) {
        // Update a deck that belongs to a card pool (limited deck)
        updateCardPoolDeckMutation.mutate(
          {
            name: value.name,
            description: value.description,
            visibility: publicToVisibilityMap[value.public],
          },
          {
            onSuccess: () => {
              toast({ title: `Deck updated!` });
              setOpen(false);
            },
            onError: error => {
              toast({
                variant: 'destructive',
                title: 'Error while updating the deck',
                description: error.message,
              });
            },
          },
        );
      } else {
        // Update a regular deck
        putDeckMutation.mutate(
          {
            name: value.name,
            description: value.description,
            format: value.format,
            public: teamEditor ? undefined : value.public,
          },
          {
            onSuccess: () => {
              toast({
                title: `Deck updated!`,
              });
              setOpen(false);
            },
          },
        );
      }
    },
  });

  const onOpenChange = useCallback(
    (open: boolean) => {
      setOpen(open);
      if (open) {
        form.setFieldValue('public', deck.public as DeckPrivacy);
        form.setFieldValue('format', deck.format);
      }
    },
    [deck.public, deck.format, form],
  );

  return (
    <Dialog
      trigger={trigger}
      header="Edit deck"
      headerDescription={
        teamEditor
          ? 'Update this team deck’s details.'
          : 'Update your deck’s details and visibility.'
      }
      open={open}
      onOpenChange={onOpenChange}
    >
      {user ? (
        <form
          className={dialogStyles.form}
          onSubmit={e => {
            e.preventDefault();
            e.stopPropagation();
            void form.handleSubmit();
          }}
        >
          <form.Field
            name="name"
            children={field => (
              <div className="flex flex-col gap-2">
                <Label htmlFor={field.name}>Name</Label>
                <Input
                  type="text"
                  id={field.name}
                  placeholder="Deck Name"
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={e => field.handleChange(e.target.value)}
                />
              </div>
            )}
          />
          <form.Field
            name="format"
            children={field => (
              <div className="flex flex-col gap-2">
                <Label htmlFor={field.name}>Format</Label>
                <div>
                  <FormatSelect
                    id={field.name}
                    value={field.state.value}
                    onChange={value => (value ? field.handleChange(value) : undefined)}
                    allowEmpty={false}
                  />
                </div>
              </div>
            )}
          />
          <form.Field
            name="description"
            children={field => (
              <div className="flex flex-col gap-2">
                <Label htmlFor={field.name}>Description</Label>
                <Textarea
                  id={field.name}
                  placeholder="Description"
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={e => field.handleChange(e.target.value)}
                />
              </div>
            )}
          />
          {!teamEditor && (
            <form.Field
              name="public"
              children={field => (
                <fieldset className="min-w-0">
                  <legend className="mb-2 text-sm font-medium">Visibility</legend>
                  <DeckPrivacySelector
                    className={dialogStyles.visibility}
                    value={field.state.value as DeckPrivacy}
                    onChange={v => field.handleChange(v)}
                  />
                  {!deck.cardPoolId && field.state.value !== 0 && (
                    <p className="mt-2 text-xs text-muted-foreground">
                      Anyone with the deck link can see all saved versions and notes, including
                      those saved while private.
                    </p>
                  )}
                </fieldset>
              )}
            />
          )}
          <div className={dialogStyles.formActions}>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? 'Saving...' : 'Save changes'}
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-col gap-4">
          Please sign in to update deck.
          <SignIn />
        </div>
      )}
    </Dialog>
  );
};

export default EditDeckDialog;
