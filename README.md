# TV-radar

Proefversie voor Omroep West en Rijnmond. De radar zoekt een paar keer per dag uit wie of wat uit de regio op de landelijke tv is (NPO, RTL, SBS) en zet dat op één pagina: wat eraan komt, wat er net gebeurde en welke kandidaten we volgen.

## Live zetten in drie stappen

1. Maak op GitHub een lege, openbare repo `tv-radar` aan en zet deze bestanden erin.
2. Ga naar Settings, Secrets and variables, Actions en voeg het geheim `MISTRAL_API_KEY` toe met je Mistral-sleutel. Zonder sleutel draait de radar ook, maar dan zie je elke genoemde plaatsnaam zonder beoordeling.
3. Ga naar Settings, Pages en kies bij Source voor "GitHub Actions". Start daarna bij Actions de workflow "TV-radar verversen" één keer met de hand. Elke ronde zet de pagina daarna zelf opnieuw online.

De pagina staat dan op `https://maxverb.github.io/tv-radar/`. Daarna ververst hij vanzelf om ongeveer 06:17, 11:17, 16:17 en 22:47 (wintertijd).

## Wat hij ophaalt

| Bron | Wat het oplevert | Bestand |
|---|---|---|
| Tv-gids (TVgids.nl) | Uitzendingen voor zeven dagen vooruit, plus programma's waarvan de beschrijving een plaats uit de regio noemt | `src/bronnen/gids.js` |
| Deelnemerspagina's (Ziggo) | Per programma wie er meedoet, waar ze wonen en wie er al uit ligt | `src/bronnen/deelnemers.js` |
| Tv-nieuws (Mediacourant, TVgids.nl) | Bekendmakingen van kandidaten en berichten over afvallers en winnaars | `src/bronnen/nieuws.js` |
| NPO-ondertitels | Wat er gisteren en vandaag gezegd is op NPO 1, 2 en 3 | `src/bronnen/ondertitels.js` |

Elke tekst gaat eerst langs de regiolijst. Alleen als er een plaats uit de regio in staat, beoordeelt Mistral of het een echt tv-moment is en wat er gebeurt. Een kandidaat die eenmaal gevonden is, krijgt er momenten bij: doet mee, is door, ligt eruit, finale, gewonnen.

## Zelf bijstellen

- `config/regio.json`: welke plaats bij welke omroep hoort. Gemeenten met `"controleren": true` zijn grensgevallen die je moet nalopen. Onderaan staan vaste combinaties die genegeerd worden, zoals "ADO Den Haag" en "Haagse politiek".
- `config/bronnen.json`: bronnen aan of uit, extra nieuwsbronnen, en `sla_over_titels` voor programma's die alleen ruis geven. Komt een dagelijks programma steeds terug met dezelfde vermelding, zet de titel dan in die lijst.

## Wat nog niet bewezen is

De code is getest met opgeslagen voorbeeldpagina's en een nagemaakte AI (`npm test`), nog niet tegen de echte sites vanaf GitHub. Bij de eerste ronde kan blijken dat:

- een site verzoeken vanaf GitHub weigert. De servers van GitHub staan buiten Nederland en NPO schermt een deel van zijn aanbod af voor het buitenland. Dat zie je aan een rode stip onder Bronnen;
- de opbouw van een pagina anders is dan verwacht. De adressen van de NPO-gids en de ondertitels komen uit een open-source project dat in december 2026 nog werd bijgewerkt, maar NPO kan ze zonder aankondiging wijzigen;
- de gidsbeschrijvingen van TVgids.nl vaak algemeen zijn en weinig plaatsnamen bevatten. De ondertitels en deelnemerspagina's leveren naar verwachting het meeste op.

## Netjes omgaan met de bronnen

De radar meldt zich met een herkenbare naam, wacht tussen twee verzoeken aan dezelfde site en haalt elke pagina zo weinig mogelijk opnieuw op. Van ondertitels en artikelen wordt alleen een korte passage rond de plaatsnaam bewaard, nooit de hele tekst. Ondertitels en artikelen zijn beschermde teksten en elke site heeft eigen voorwaarden, dus laat dit toetsen voordat de proef een vaste dienst wordt.

## Kosten

GitHub Actions en Pages zijn gratis voor een openbare repo. Mistral rekent per beoordeelde tekst. Er gaan naar schatting enkele tientallen korte teksten per dag naar het kleine model, met een plafond van 160 per ronde (`config/bronnen.json`, onder `ai`).

## Later naar Journalytics

De radar schrijft alles naar `docs/data.json`. Een tabblad op journalytics.nl kan dat bestand rechtstreeks inlezen, zonder dat deze scraper hoeft te verhuizen.
