export type IngredientRole = 'main' | 'supporting';

export interface Recipe {
  id: string;
  title: string;
  summary: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RecipeIngredient {
  id: string;
  recipeId: string;
  name: string;
  normalizedName: string;
  quantity: string | null;
  unit: string | null;
  role: IngredientRole;
  sortOrder: number;
}

export interface RecipeStep {
  id: string;
  recipeId: string;
  stepNumber: number;
  instruction: string;
}

export interface StepTweak {
  id: string;
  recipeId: string;
  stepId: string;
  authorName: string;
  note: string;
  createdAt: string;
}
