import { test } from 'node:test';
import assert from 'node:assert/strict';
import { etatOnglet, ressembleProd, verifierAction, verifierRequete } from '../lib/garde-fous.js';

const reglages = { domainesRecette: ['recette.boutique.fr', 'monsite-v2.netlify.app'], domainesProd: ['www.boutique.fr'] };

test('domaine de recette déclaré, y compris ses sous-domaines', () => {
  assert.equal(etatOnglet('https://recette.boutique.fr/panier', reglages).etat, 'recette');
  assert.equal(etatOnglet('https://api.recette.boutique.fr/x', reglages).etat, 'recette');
  assert.equal(etatOnglet('https://monsite-v2.netlify.app/', reglages).etat, 'recette');
});

test('production déclarée ou supposée : alerte', () => {
  assert.equal(etatOnglet('https://www.boutique.fr/', reglages).etat, 'prod');
  assert.equal(etatOnglet('https://www.intermarche.com/', reglages).etat, 'prod');
  assert.equal(etatOnglet('https://devis-express.fr/', reglages).etat, 'prod');
});

test('un nom de recette non déclaré est inconnu, pas production', () => {
  assert.equal(etatOnglet('https://staging.autre.fr/', reglages).etat, 'inconnu');
  assert.equal(etatOnglet('https://qa2.autre.fr/', reglages).etat, 'inconnu');
  assert.equal(etatOnglet('http://localhost:3000/', reglages).etat, 'inconnu');
  assert.equal(ressembleProd('preprod-shop.example.com', reglages), false);
});

test('pages non testables', () => {
  assert.equal(etatOnglet('chrome://extensions', reglages).etat, 'interdit');
});

test('actions destructives, paiements et envois en masse sont signalés comme risqués en recette', () => {
  assert.equal(verifierAction({ type: 'cliquer', libelle: 'Supprimer mon adresse' }).niveau, 'risque');
  assert.equal(verifierAction({ type: 'cliquer', libelle: 'Annuler la commande' }).niveau, 'risque');
  assert.equal(verifierAction({ type: 'cliquer', libelle: 'Payer 49,90 €' }).niveau, 'risque');
  assert.equal(verifierAction({ type: 'cliquer', libelle: 'Envoyer un e-mail à tous' }).niveau, 'risque');
  assert.equal(verifierAction({ type: 'cliquer', libelle: 'Ajouter au panier' }).niveau, 'normal');
  assert.equal(verifierAction({ type: 'cliquer', libelle: 'Valider la demande' }).niveau, 'normal');
  assert.equal(verifierAction({ type: 'cliquer', libelle: 'Annuler la demande QA-AUTO-congé' }).niveau, 'risque');
  assert.equal(verifierAction({ type: 'lire_page' }).niveau, 'normal');
  assert.equal(verifierAction({ type: 'audit_accessibilite' }).niveau, 'normal');
});

test('en production : lecture seule', () => {
  const prod = { prod: true };
  assert.equal(verifierAction({ type: 'cliquer', libelle: 'Voir le produit' }, prod).niveau, 'normal');
  assert.equal(verifierAction({ type: 'cliquer', libelle: 'Payer' }, prod).niveau, 'refuser');
  assert.equal(verifierAction({ type: 'saisir', libelle: 'Email', texte: 'a@b.fr' }, prod).niveau, 'refuser');
  assert.equal(verifierAction({ type: 'naviguer' }, prod).niveau, 'normal');
});

test('seules les cartes de test déclarées peuvent être saisies', () => {
  const opts = { cartesTest: ['4242 4242 4242 4242'] };
  assert.equal(verifierAction({ type: 'saisir', texte: '4242 4242 4242 4242' }, opts).niveau, 'normal');
  assert.equal(verifierAction({ type: 'saisir', texte: '4970 1012 3456 7890' }, opts).niveau, 'refuser');
});

test('requêtes API : recette seulement, DELETE risqué, production en lecture', () => {
  const onglet = 'https://recette.boutique.fr/compte';
  assert.equal(verifierRequete({ methode: 'GET', url: 'https://recette.boutique.fr/api/orders?status=delivered' }, reglages, onglet).niveau, 'normal');
  assert.equal(verifierRequete({ methode: 'POST', url: 'https://recette.boutique.fr/api/cart' }, reglages, onglet).niveau, 'normal');
  assert.equal(verifierRequete({ methode: 'DELETE', url: 'https://recette.boutique.fr/api/cart/1' }, reglages, onglet).niveau, 'risque');
  assert.equal(verifierRequete({ methode: 'GET', url: 'https://evil.example.com/' }, reglages, onglet).niveau, 'refuser');
  assert.equal(verifierRequete({ methode: 'POST', url: 'https://www.boutique.fr/api/x' }, reglages, 'https://www.boutique.fr/').niveau, 'refuser');
});
