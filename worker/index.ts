import type { Env } from './types';

type IngredientRole = 'main' | 'supporting';

interface IngredientInput {
  name: string;
  quantity?: string | null;
  unit?: string | null;
  role?: IngredientRole;
  sortOrder?: number;
}

interface StepInput {
  stepNumber?: number;
  instruction: string;
}

interface RecipePayload {
  title?: string;
  summary?: string | null;
  ingredients?: IngredientInput[];
  steps?: StepInput[];
}

function normalizeIngredient(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\b(fresh|boneless|skinless|chopped|diced|minced|sliced|organic)\b/g, ' ')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function readJson<T>(request: Request): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    const data = (await request.json()) as T;
    return { ok: true, data };
  } catch {
    return { ok: false, error: 'Invalid JSON body' };
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method.toUpperCase();

    if (!pathname.startsWith('/api/')) {
      return new Response('Not found', { status: 404 });
    }

    try {
      if (pathname === '/api/health' && method === 'GET') {
        await env.DB.prepare('SELECT 1').first();
        return jsonResponse({ ok: true, hasDb: Boolean(env.DB) });
      }

      // GET /api/recipes?mainIngredient=beef
      if (pathname === '/api/recipes' && method === 'GET') {
        const mainIngredient = url.searchParams.get('mainIngredient')?.trim().toLowerCase() ?? '';

        if (mainIngredient) {
          const normalizedQuery = normalizeIngredient(mainIngredient) || mainIngredient;
          const { results } = await env.DB.prepare(
            `SELECT DISTINCT r.id, r.title, r.summary, r.created_at, r.updated_at
             FROM recipes r
             JOIN recipe_ingredients i ON i.recipe_id = r.id
             WHERE i.role = 'main'
               AND (LOWER(i.normalized_name) LIKE ? OR LOWER(i.name) LIKE ?)
             ORDER BY r.updated_at DESC`
          )
            .bind(`%${normalizedQuery}%`, `%${mainIngredient}%`)
            .all();

          return jsonResponse({ recipes: results ?? [] });
        }

        const { results } = await env.DB.prepare(
          `SELECT id, title, summary, created_at, updated_at
           FROM recipes
           ORDER BY updated_at DESC`
        ).all();

        return jsonResponse({ recipes: results ?? [] });
      }

      // POST /api/recipes
      if (pathname === '/api/recipes' && method === 'POST') {
        const parsed = await readJson<RecipePayload>(request);
        if (!parsed.ok) return jsonResponse({ error: parsed.error }, 400);

        const title = parsed.data.title?.trim();
        if (!title) return jsonResponse({ error: 'Title is required' }, 400);

        const id = crypto.randomUUID();
        const now = new Date().toISOString();
        const summary = parsed.data.summary?.trim() || null;
        const ingredients = Array.isArray(parsed.data.ingredients) ? parsed.data.ingredients : [];
        const steps = Array.isArray(parsed.data.steps) ? parsed.data.steps : [];

        const statements: D1PreparedStatement[] = [
          env.DB.prepare(
            `INSERT INTO recipes (id, title, summary, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?)`
          ).bind(id, title, summary, now, now),
        ];

        ingredients.forEach((ing, idx) => {
          const name = ing.name?.trim();
          if (!name) return;
          const role: IngredientRole = ing.role === 'main' ? 'main' : 'supporting';
          const normalized = normalizeIngredient(name) || name.toLowerCase();
          statements.push(
            env.DB.prepare(
              `INSERT INTO recipe_ingredients
                (id, recipe_id, name, normalized_name, quantity, unit, role, sort_order)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              crypto.randomUUID(),
              id,
              name,
              normalized,
              ing.quantity?.trim() || null,
              ing.unit?.trim() || null,
              role,
              ing.sortOrder ?? idx + 1
            )
          );
        });

        steps.forEach((step, idx) => {
          const instruction = step.instruction?.trim();
          if (!instruction) return;
          statements.push(
            env.DB.prepare(
              `INSERT INTO recipe_steps (id, recipe_id, step_number, instruction)
               VALUES (?, ?, ?, ?)`
            ).bind(crypto.randomUUID(), id, step.stepNumber ?? idx + 1, instruction)
          );
        });

        await env.DB.batch(statements);

        return jsonResponse(
          {
            id,
            title,
            summary,
            created_at: now,
            updated_at: now,
          },
          201
        );
      }

      // Match /api/recipes/:id/steps/:stepId/tweaks
      const tweakCreateMatch = pathname.match(/^\/api\/recipes\/([^/]+)\/steps\/([^/]+)\/tweaks$/);
      if (tweakCreateMatch && method === 'POST') {
        const [, recipeId, stepId] = tweakCreateMatch;
        const parsed = await readJson<{ note?: string; authorName?: string }>(request);
        if (!parsed.ok) return jsonResponse({ error: parsed.error }, 400);

        const note = parsed.data.note?.trim();
        if (!note) return jsonResponse({ error: 'Note is required' }, 400);

        const stepRow = await env.DB.prepare(
          `SELECT id FROM recipe_steps WHERE id = ? AND recipe_id = ?`
        )
          .bind(stepId, recipeId)
          .first();

        if (!stepRow) return jsonResponse({ error: 'Step not found for this recipe' }, 404);

        const id = crypto.randomUUID();
        const authorName = parsed.data.authorName?.trim() || 'Me';
        const createdAt = new Date().toISOString();

        await env.DB.prepare(
          `INSERT INTO step_tweaks (id, recipe_id, step_id, author_name, note, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
          .bind(id, recipeId, stepId, authorName, note, createdAt)
          .run();

        return jsonResponse(
          {
            id,
            recipe_id: recipeId,
            step_id: stepId,
            author_name: authorName,
            note,
            created_at: createdAt,
          },
          201
        );
      }

      // Match /api/tweaks/:tweakId
      const tweakDeleteMatch = pathname.match(/^\/api\/tweaks\/([^/]+)$/);
      if (tweakDeleteMatch && method === 'DELETE') {
        const [, tweakId] = tweakDeleteMatch;
        const res = await env.DB.prepare(`DELETE FROM step_tweaks WHERE id = ?`).bind(tweakId).run();
        if (!res.meta.changes) return jsonResponse({ error: 'Tweak not found' }, 404);
        return jsonResponse({ deleted: true, id: tweakId });
      }

      // Match /api/recipes/:id
      const recipeDetailMatch = pathname.match(/^\/api\/recipes\/([^/]+)$/);
      if (recipeDetailMatch) {
        const [, recipeId] = recipeDetailMatch;

        if (method === 'GET') {
          const recipe = await env.DB.prepare(
            `SELECT id, title, summary, created_at, updated_at
             FROM recipes WHERE id = ?`
          )
            .bind(recipeId)
            .first<{
              id: string;
              title: string;
              summary: string | null;
              created_at: string;
              updated_at: string;
            }>();

          if (!recipe) return jsonResponse({ error: 'Recipe not found' }, 404);

          const [ingredientsRes, stepsRes, tweaksRes] = await Promise.all([
            env.DB.prepare(
              `SELECT id, recipe_id, name, normalized_name, quantity, unit, role, sort_order
               FROM recipe_ingredients
               WHERE recipe_id = ?
               ORDER BY sort_order ASC`
            )
              .bind(recipeId)
              .all(),
            env.DB.prepare(
              `SELECT id, recipe_id, step_number, instruction
               FROM recipe_steps
               WHERE recipe_id = ?
               ORDER BY step_number ASC`
            )
              .bind(recipeId)
              .all(),
            env.DB.prepare(
              `SELECT id, recipe_id, step_id, author_name, note, created_at
               FROM step_tweaks
               WHERE recipe_id = ?
               ORDER BY created_at ASC`
            )
              .bind(recipeId)
              .all(),
          ]);

          const tweaksByStep = new Map<string, unknown[]>();
          for (const tweak of tweaksRes.results ?? []) {
            const sId = String((tweak as { step_id: string }).step_id);
            const list = tweaksByStep.get(sId) ?? [];
            list.push(tweak);
            tweaksByStep.set(sId, list);
          }

          const stepsWithTweaks = (stepsRes.results ?? []).map((step) => {
            const s = step as { id: string; recipe_id: string; step_number: number; instruction: string };
            return {
              ...s,
              tweaks: tweaksByStep.get(s.id) ?? [],
            };
          });

          return jsonResponse({
            ...recipe,
            ingredients: ingredientsRes.results ?? [],
            steps: stepsWithTweaks,
          });
        }

        if (method === 'PUT') {
          const existing = await env.DB.prepare(`SELECT id, created_at FROM recipes WHERE id = ?`)
            .bind(recipeId)
            .first<{ id: string; created_at: string }>();

          if (!existing) return jsonResponse({ error: 'Recipe not found' }, 404);

          const parsed = await readJson<RecipePayload>(request);
          if (!parsed.ok) return jsonResponse({ error: parsed.error }, 400);

          const title = parsed.data.title?.trim();
          if (!title) return jsonResponse({ error: 'Title is required' }, 400);

          const summary = parsed.data.summary?.trim() || null;
          const updatedAt = new Date().toISOString();
          const statements: D1PreparedStatement[] = [
            env.DB.prepare(
              `UPDATE recipes SET title = ?, summary = ?, updated_at = ? WHERE id = ?`
            ).bind(title, summary, updatedAt, recipeId),
          ];

          // Replace ingredients cleanly when provided
          if (Array.isArray(parsed.data.ingredients)) {
            statements.push(
              env.DB.prepare(`DELETE FROM recipe_ingredients WHERE recipe_id = ?`).bind(recipeId)
            );
            parsed.data.ingredients.forEach((ing, idx) => {
              const name = ing.name?.trim();
              if (!name) return;
              const role: IngredientRole = ing.role === 'main' ? 'main' : 'supporting';
              const normalized = normalizeIngredient(name) || name.toLowerCase();
              statements.push(
                env.DB.prepare(
                  `INSERT INTO recipe_ingredients
                    (id, recipe_id, name, normalized_name, quantity, unit, role, sort_order)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
                ).bind(
                  crypto.randomUUID(),
                  recipeId,
                  name,
                  normalized,
                  ing.quantity?.trim() || null,
                  ing.unit?.trim() || null,
                  role,
                  ing.sortOrder ?? idx + 1
                )
              );
            });
          }

          // If steps are provided, update existing steps in-place where possible so step_tweaks stay attached
          if (Array.isArray(parsed.data.steps)) {
            const currentStepsRes = await env.DB.prepare(
              `SELECT id, step_number FROM recipe_steps WHERE recipe_id = ? ORDER BY step_number ASC`
            )
              .bind(recipeId)
              .all<{ id: string; step_number: number }>();

            const existingSteps = currentStepsRes.results ?? [];
            const validSteps = parsed.data.steps
              .map((s) => s.instruction?.trim())
              .filter((inst): inst is string => Boolean(inst));

            validSteps.forEach((instruction, idx) => {
              const stepNumber = idx + 1;
              const matched = existingSteps[idx];
              if (matched) {
                statements.push(
                  env.DB.prepare(
                    `UPDATE recipe_steps SET step_number = ?, instruction = ? WHERE id = ?`
                  ).bind(stepNumber, instruction, matched.id)
                );
              } else {
                statements.push(
                  env.DB.prepare(
                    `INSERT INTO recipe_steps (id, recipe_id, step_number, instruction)
                     VALUES (?, ?, ?, ?)`
                  ).bind(crypto.randomUUID(), recipeId, stepNumber, instruction)
                );
              }
            });

            if (existingSteps.length > validSteps.length) {
              for (let i = validSteps.length; i < existingSteps.length; i++) {
                statements.push(
                  env.DB.prepare(`DELETE FROM recipe_steps WHERE id = ?`).bind(existingSteps[i].id)
                );
              }
            }
          }

          await env.DB.batch(statements);
          return jsonResponse({ id: recipeId, title, summary, updated_at: updatedAt });
        }

        if (method === 'DELETE') {
          const res = await env.DB.prepare(`DELETE FROM recipes WHERE id = ?`).bind(recipeId).run();
          if (!res.meta.changes) return jsonResponse({ error: 'Recipe not found' }, 404);
          return jsonResponse({ deleted: true, id: recipeId });
        }
      }

      return jsonResponse({ error: 'API route not found' }, 404);
    } catch (err) {
      console.error('Worker error:', err);
      return jsonResponse({ error: 'Internal server error' }, 500);
    }
  },
};
