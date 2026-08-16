DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='contracts' AND column_name='failed_step')
     AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='contracts' AND column_name='error_step') THEN
    ALTER TABLE public.contracts RENAME COLUMN failed_step TO error_step;
  END IF;
END $$;