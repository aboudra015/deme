# 0006 — Catalogue de services, changements et problèmes

Date : 2026-11-30 · Statut : accepté

## Décision

- **Un seul objet « ticket »** pour les quatre pratiques ITIL (incident, demande, problème, changement), distinguées par
  `type`. Les colonnes propres aux problèmes (cause racine, contournement) et aux changements (type, risque, fenêtre,
  plans de mise en œuvre et de retour arrière) sont nullables. Historique, SLA, commentaires et pièces jointes restent communs.
- **Catalogue** (`service_items`) : un article = un formulaire dynamique (champs JSON : texte, texte long, nombre, date,
  liste, case), une équipe de destination et un approbateur facultatif. L'administrateur saisit les champs sous forme
  de lignes « Libellé | type | obligatoire | options » : pas d'éditeur glisser-déposer, rien à télécharger, utilisable en 3G.
  Les réponses sont validées côté serveur ; l'équipe et l'approbateur viennent de l'article, jamais du formulaire.
- **Approbations** (`ticket_approvals`) : le ticket reste en `awaiting_approval` (horloge SLA en pause) jusqu'à
  l'accord de tous les approbateurs ; un seul refus, motivé, l'annule. Le SLA court à partir de l'approbation.
- **Changements** : standard = pré-approuvé ; normal et urgent = approbation par le CAB, par défaut tous les
  administrateurs. Le calendrier signale les fenêtres qui se chevauchent.
- **Problèmes** : un incident se rattache à un problème ouvert ; la résolution du problème résout les incidents
  rattachés et leur ajoute un commentaire avec le contournement.
- **Offres** : catalogue dès Essentiel, changements et problèmes en Pro (et pendant l'essai).

## Conséquences

Pas de moteur de workflow générique : un seul niveau d'approbation, à l'unanimité. Suffisant pour une PME ;
des approbations multi-niveaux pourront s'ajouter plus tard sans changer le modèle (ordre sur `ticket_approvals`).
