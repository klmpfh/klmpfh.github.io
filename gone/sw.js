'use strict';

/* =============================================================================
 * Service Worker für /gone/ – macht die Seite installierbar und offline nutzbar.
 * Die Seite selbst (index.html, mit eingebettetem CSS/JS) kommt network-first,
 * damit Änderungen sofort ankommen; offline gibt es die zuletzt geladene Fassung.
 * Gemeinsame Dateien und Icons kommen aus dem Cache und werden im Hintergrund
 * aufgefrischt. Bei Änderungen an der Liste unten oder an nav.js
 * ASSET_VERSION erhöhen und dieselbe Zahl in index.html bei nav.js eintragen.
 * ========================================================================== */
var ASSET_VERSION = '2';
var CACHE_VERSION = 'gone-v' + ASSET_VERSION;
var V = '?v=' + ASSET_VERSION;

var APP_SHELL = [
    './',
    './manifest.webmanifest',
    '../assets/css/reset.css',
    '../assets/css/theme.css',
    '../assets/js/nav.js' + V,
    '../assets/js/escape-html.js',
    '../assets/img/favicon.svg',
    './icons/icon-180.png',
    './icons/icon-192.png',
    './icons/icon-512.png'
];

self.addEventListener('install', function (event) {
    event.waitUntil(
        caches.open(CACHE_VERSION)
            .then(function (cache) { return cache.addAll(APP_SHELL.map(function (url) { return new Request(url, { cache: 'reload' }); })); })
            .then(function () { return self.skipWaiting(); })
    );
});

self.addEventListener('activate', function (event) {
    event.waitUntil(
        caches.keys()
            .then(function (keys) {
                return Promise.all(keys
                    .filter(function (key) { return key.indexOf('gone-') === 0 && key !== CACHE_VERSION; })
                    .map(function (key) { return caches.delete(key); }));
            })
            .then(function () { return self.clients.claim(); })
    );
});

self.addEventListener('fetch', function (event) {
    if (event.request.method !== 'GET') return;

    if (event.request.mode === 'navigate') {
        event.respondWith(
            fetch(event.request).then(function (response) {
                if (response && response.ok) {
                    var copy = response.clone();
                    caches.open(CACHE_VERSION).then(function (cache) { cache.put('./', copy); });
                }
                return response;
            }).catch(function () {
                return caches.match('./');
            })
        );
        return;
    }

    // Nur im eigenen Cache suchen: caches.match() ohne cacheName durchsucht
    // auch die der anderen Apps (gleiche Domain) und lieferte sonst deren
    // womöglich veraltete nav.js. "no-cache" fragt beim Auffrischen wirklich
    // beim Server nach statt im HTTP-Cache des Browsers.
    event.respondWith(
        caches.match(event.request, { cacheName: CACHE_VERSION }).then(function (cached) {
            var networkFetch = fetch(event.request, { cache: 'no-cache' }).then(function (response) {
                if (response && response.ok) {
                    var copy = response.clone();
                    caches.open(CACHE_VERSION).then(function (cache) { cache.put(event.request, copy); });
                }
                return response;
            }).catch(function () { return cached; });
            return cached || networkFetch;
        })
    );
});
