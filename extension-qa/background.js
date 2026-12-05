// Service d'arrière-plan : ouvre le panneau au clic et affiche un badge PROD rouge
// sur l'icône quand l'onglet ressemble à la production, même panneau fermé.

import { etatOnglet } from './lib/garde-fous.js';
import { lireReglages } from './lib/stockage.js';

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

const BADGES = {
  prod: { text: 'PROD', color: '#c62828' },
  recette: { text: 'OK', color: '#2e7d32' },
};

async function majBadge(tabId, url) {
  const reglages = await lireReglages();
  const { etat } = etatOnglet(url || '', reglages);
  const badge = BADGES[etat] || { text: '', color: '#777' };
  await chrome.action.setBadgeText({ tabId, text: badge.text });
  await chrome.action.setBadgeBackgroundColor({ tabId, color: badge.color });
}

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.url || info.status === 'complete') majBadge(tabId, tab.url).catch(() => {});
});
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab) majBadge(tabId, tab.url).catch(() => {});
});
