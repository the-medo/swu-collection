import { z } from 'zod';

export function karabastLinkSearch(development: boolean) {
  return z.object({
    response_type: z.literal('code'),
    client_id: z.string().min(1),
    karabast_user_id: z.string().min(1),
    scope: z.string().optional(),
    redirect_uri: z
      .string()
      .refine(
        url =>
          url === 'https://karabast.net/api/swubase' ||
          (development && url === 'http://localhost:3000/api/swubase'),
      ),
  });
}
