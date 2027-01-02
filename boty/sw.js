'use strict';

/* =============================================================================
 * Service Worker für /boty/ – macht die Seite installierbar und offline nutzbar.
 * Die Seite selbst kommt network-first, CSS, JS und Icons aus dem Cache und werden
 * im Hintergrund aufgefrischt. Bei jeder Änderung an index.html, style.css, js/*.js
 * oder nav.js ASSET_VERSION erhöhen und dieselbe Zahl in index.html bei allen
 * "?v=..."-Verweisen eintragen (Begründung siehe sport/sw.js).
 * ========================================================================== */
var ASSET_VERSION = '1.11';
var CACHE_VERSION = 'boty-v' + ASSET_VERSION;
var V = '?v=' + ASSET_VERSION;

var APP_SHELL = [
    './',
    './manifest.webmanifest',
    './style.css' + V,
    './js/state.js' + V,
    './js/image.js' + V,
    './js/app.js' + V,
    '../assets/css/reset.css',
    '../assets/css/theme.css',
    '../assets/js/nav.js' + V,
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
                    .filter(function (key) { return key.indexOf('boty-') === 0 && key !== CACHE_VERSION; })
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
