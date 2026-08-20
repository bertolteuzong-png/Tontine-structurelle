# 🔔 Guide de configuration des notifications push

Le code est déjà écrit et inclus dans le projet. Voici les étapes que TOI seul peux faire (je ne peux pas accéder à tes comptes) pour les activer.

## Étape 1 — Récupérer la clé Firebase

1. Va sur console.firebase.google.com → ton projet
2. Clique sur la roue dentée (haut à gauche) → "Paramètres du projet"
3. Onglet "Comptes de service"
4. Clique "Générer une nouvelle clé privée" → confirme
5. Un fichier `.json` se télécharge → ouvre-le avec le Bloc-notes

Tu y trouveras 3 informations à garder sous la main :
- `project_id`
- `client_email`
- `private_key` (un long texte qui commence par `-----BEGIN PRIVATE KEY-----`)

## Étape 2 — Ajouter ces informations dans Vercel

1. Va sur vercel.com → ton projet (celui de Tontine Structurelle)
2. Onglet "Settings" → "Environment Variables"
3. Ajoute ces 3 variables une par une :
   - `FIREBASE_PROJECT_ID` = le project_id
   - `FIREBASE_CLIENT_EMAIL` = le client_email
   - `FIREBASE_PRIVATE_KEY` = le private_key (colle-le tel quel, avec les `-----BEGIN...`)
4. Ajoute une 4ème variable :
   - `CRON_SECRET` = invente un mot de passe long et complexe (ex: `Tontine2026SecretXk9pL`), note-le quelque part

## Étape 3 — Redéployer

Après avoir ajouté les variables, va dans l'onglet "Deployments" → clique sur les "..." du dernier déploiement → "Redeploy".

## Étape 4 — Créer le compte cron-job.org

1. Va sur cron-job.org → crée un compte gratuit (aucune carte requise)
2. Clique "Create cronjob"
3. URL : `https://TON-SITE.vercel.app/api/check-reminders` (remplace par ton vraie adresse Vercel)
4. Fréquence : toutes les heures
5. Dans "Advanced" → "Headers" → ajoute un header nommé `x-cron-secret` avec la même valeur que ton `CRON_SECRET`
6. Sauvegarde

C'est tout — les notifications sont actives après ces 4 étapes.
