ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS title text;
UPDATE public.deals SET title = 'Contrato' WHERE title IS NULL;
ALTER TABLE public.deals ALTER COLUMN title SET NOT NULL;