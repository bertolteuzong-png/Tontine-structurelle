# 🚀 Guide de déploiement — Tontine Structurelle

*Ce document décrit l'architecture réelle du projet, avec le dossier `api/` (3 fonctions désormais, voir Chantier 5) et les 2 tâches programmées via cron-job.org.*

## Étape 1 — Installer les dépendances
```bash
npm install
```

## Étape 2 — Tester en local
```bash
npm run dev
```
Ouvre http://localhost:5173

⚠️ Les fonctions du dossier `api/` (notifications push, rappels) ne fonctionnent PAS avec `npm run dev` seul — Vite ne sait pas exécuter des fonctions serverless Vercel. Pour les tester en local, il faut la CLI Vercel (`vercel dev`) avec les variables d'environnement de l'étape 4 configurées localement dans un fichier `.env` non commité. Sinon, elles ne sont testables qu'une fois déployées sur Vercel.

## Étape 3 — Règles Firestore
1. Va sur console.firebase.google.com
2. Ton projet (`tontine-structurelle-f3361`) → Firestore Database → Règles
3. Copie-colle tout le contenu de `firestore.rules`
4. Clique "Publier"

## Étape 4 — Variables d'environnement Vercel (obligatoire, dossier `api/`)

Le dossier `api/` contient 3 fonctions serveur qui utilisent `firebase-admin` : `notify-event.js` (notifications déclenchées par une action utilisateur), `check-reminders.js` (rappels programmés) et `auto-advance.js` (nouveau, Chantier 5 : fait toujours avancer le cycle à minuit pour toutes les tontines, et applique en plus la pénalité à l'heure limite pour celles où "Pénalité automatique" est activée dans Paramètres → Pénalités). Ces 3 fonctions ont besoin des 4 mêmes variables d'environnement pour fonctionner — sans elles, elles renvoient une erreur.

**Variable d'environnement** : un réglage secret (comme un mot de passe) que Vercel garde côté serveur, jamais visible dans le code envoyé au navigateur. On les configure dans Vercel, pas dans un fichier du projet.

1. Va sur console.firebase.google.com → ton projet → ⚙️ Paramètres du projet → Comptes de service
2. Clique "Générer une nouvelle clé privée" → télécharge le fichier JSON
3. Ouvre ce JSON et repère 3 champs : `project_id`, `client_email`, `private_key`
4. Va sur vercel.com → ton projet → Settings → Environment Variables, et ajoute :
   - `FIREBASE_PROJECT_ID` = valeur de `project_id`
   - `FIREBASE_CLIENT_EMAIL` = valeur de `client_email`
   - `FIREBASE_PRIVATE_KEY` = valeur de `private_key` (copie-la telle quelle, guillemets et retours à la ligne `\n` inclus)
   - `CRON_SECRET` = une longue chaîne aléatoire inventée par toi-même (sert à vérifier que seul cron-job.org peut déclencher les rappels)
5. Redéploie le projet pour que les nouvelles variables soient prises en compte (Vercel → Deployments → ⋯ → Redeploy)

Le fichier `.env.example` à la racine du projet documente ces 4 variables (à titre indicatif seulement — ne jamais y mettre les vraies valeurs, ce fichier est suivi par Git).

## Étape 5 — cron-job.org (2 tâches programmées désormais)

Deux tâches séparées sont nécessaires — ne pas les confondre, elles n'appellent pas la même adresse et n'ont pas la même fréquence.

**Tâche 1 (existante) — rappels de cotisation, toutes les heures**
1. Va sur cron-job.org, connecte-toi (compte déjà créé)
2. Crée une tâche planifiée (cronjob) qui appelle, toutes les heures :
   `https://tontine-structurelle-ci6b.vercel.app/api/check-reminders`
3. Dans les réglages avancés de la tâche, ajoute un en-tête ("header") HTTP personnalisé :
   `x-cron-secret` = la même valeur que `CRON_SECRET` configurée à l'étape 4 dans Vercel

**Tâche 2 (nouvelle, Chantier 5) — pénalités et passage de cycle automatiques, toutes les 5 minutes**
1. Sur cron-job.org, crée une 2ème tâche planifiée qui appelle, toutes les 5 minutes cette fois (pas toutes les heures) :
   `https://tontine-structurelle-ci6b.vercel.app/api/auto-advance`
2. Ajoute le même en-tête que pour la tâche 1 : `x-cron-secret` = la même valeur que `CRON_SECRET`
3. Cette fréquence plus rapide (5 min au lieu d'1h) sert uniquement à ce que la pénalité tombe le plus près possible de l'heure limite exacte définie dans une tontine — le passage de cycle, lui, se déclenche toujours à minuit peu importe la fréquence de vérification

Pour les deux tâches : vérifie régulièrement sur cron-job.org → "Execution history" que les appels renvoient bien un code `200` (et non `401`, qui signifierait que le `x-cron-secret` ne correspond pas).

Voir aussi `NOTIFICATIONS_SETUP.md` pour le détail complet de la mise en place des notifications push (obtention de la clé VAPID, etc.).

## Étape 6 — GitHub
```bash
git init
git add .
git commit -m "Tontine Structurelle"
git branch -M main
git remote add origin https://github.com/bertolteuzong-png/tontine-structurelle.git
git push -u origin main
```

## Étape 7 — Vercel
1. Va sur vercel.com → New Project
2. Importe le repo GitHub `bertolteuzong-png/tontine-structurelle`
3. Framework : Vite (détecté automatiquement) — le dossier `api/` est aussi détecté et déployé automatiquement comme fonctions serverless, aucune config supplémentaire n'est nécessaire pour ça
4. Vérifie que les 4 variables d'environnement de l'étape 4 sont bien renseignées AVANT le premier déploiement (sinon les fonctions `api/` échoueront silencieusement)
5. Clique Deploy
6. Chaque `git push` sur la branche `main` redéploie automatiquement l'app sur `https://tontine-structurelle-ci6b.vercel.app`

## Notes importantes
- `firestore.rules` → copie dans la console Firebase (étape 3), jamais déployé automatiquement par Vercel
- Les notifications push fonctionnent sur Android + Safari iOS 16.4+
- Images stockées en Base64 dans Firestore (gratuit)
- Le dossier `api/` et cron-job.org sont indispensables pour : les notifications push déclenchées par une action (chat, sondage...), les rappels de cotisation programmés, et depuis le Chantier 5 les pénalités et passages de cycle automatiques. Sans les 4 variables d'environnement de l'étape 4 correctement renseignées, aucune de ces fonctionnalités ne marche, même si le reste de l'app fonctionne normalement.
- Le passage de cycle est désormais toujours automatique, pour toutes les tontines, sans interrupteur ni bouton manuel : il se déclenche à minuit une fois l'heure limite du jour dépassée. Seule la pénalité reste optionnelle, via l'interrupteur "Pénalité automatique" dans Paramètres (activée par défaut) — si l'admin la désactive, il garde la main pour l'appliquer lui-même (bouton "NC" dans Participation), débloqué uniquement une fois l'heure limite passée.
