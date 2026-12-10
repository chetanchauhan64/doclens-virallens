import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/.next/**", "**/next-env.d.ts", "**/node_modules/**", ".generated/**"] },
  ...tseslint.configs.recommended,
);
