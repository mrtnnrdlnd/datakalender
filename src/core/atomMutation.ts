import { AtomMutationInput, AtomSchema } from './schema';
import { normalizeDateTimeInput } from './datetime';

/**
 * Gör om agentens mutate-indata till en fullständig Atom. Datum utan tid blir
 * midnatt UTC, och raden får ny `updated_at` så att den vinner över äldre rader.
 */
export function prepareAtomMutation(
  input: AtomMutationInput,
  now: string,
  fallbackId: string
) {
  return AtomSchema.parse({
    ...input,
    start: normalizeDateTimeInput(input.start),
    end: input.end ? normalizeDateTimeInput(input.end) : null,
    deleted_at: input.deleted_at ? normalizeDateTimeInput(input.deleted_at) : null,
    id: input.id ?? fallbackId,
    updated_at: now,
  });
}
