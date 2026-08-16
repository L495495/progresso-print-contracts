# Padronização visual — identidade azul-marinho Omie

Escopo estritamente visual, sem alterar lógica, integrações, Supabase, Ploomes, Microsoft Graph, envio de e-mail, rotas, formulários ou dados.

## Alterações

1. **src/styles.css**
   - Substituir a paleta vermelha atual pela paleta azul-marinho da Central Financeira Omie nos tokens `:root` e `.dark`:
     - `primary`: `oklch(0.33 0.09 260)`
     - `primary-foreground`: `oklch(0.985 0.005 250)`
     - `background`: `oklch(0.985 0.003 250)`
     - `foreground`: `oklch(0.24 0.045 260)`
     - `accent`: `oklch(0.93 0.03 250)`
     - `ring`: `oklch(0.55 0.12 255)`
     - `sidebar`: `oklch(0.25 0.07 262)`
     - `sidebar-foreground`: `oklch(0.9 0.015 250)`
     - `sidebar-primary`: `oklch(0.62 0.14 250)`
     - `sidebar-primary-foreground`: `oklch(0.985 0.005 250)`
     - `sidebar-accent`: `oklch(0.32 0.075 262)`
     - `sidebar-accent-foreground`: `oklch(0.9 0.015 250)`
     - `sidebar-border`: `oklch(0.35 0.06 262)`
   - Adicionar variáveis semânticas `navy` e `navy-foreground` em `:root` e `.dark`:
     - `navy`: `oklch(0.27 0.075 262)`
     - `navy-foreground`: `oklch(0.97 0.008 250)`
   - Registrar `--color-navy` e `--color-navy-foreground` no bloco `@theme inline` para gerar utilitários `bg-navy`, `text-navy`, etc.

2. **src/routes/auth.tsx**
   - Trocar o fundo da tela de login de `bg-muted/30` para `bg-navy`.

3. **src/routes/redefinir-senha.tsx**
   - Trocar o fundo da tela de redefinição de senha de `bg-muted/30` para `bg-navy`.

## Preservação

- Todos os textos, rótulos, validações, comportamentos e responsividade das telas auth e redefinir-senha permanecem inalterados.
- Nenhuma lógica de negócio, rota, formulário, chamada de API, secret, configuração ou publicação será modificada.

## Validação

- Verificar visualmente o preview nas telas `/auth` e `/redefinir-senha`.
- Confirmar que o typecheck continua limpo.
- Não publicar; manter apenas no preview.
