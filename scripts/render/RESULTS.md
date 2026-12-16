# Render measurements

These are single Robolectric API 34 samples for the base in CALLERS.md and the local candidate. See README.md for reproducible commands and instrumentation limits. No device measurements were taken. A single value means the same result before and after. The arrow separates the baseline and candidate. Counters cover scene membership changes, root passes, UI thread bytes and allocation events, and attached listener slots. Times in microseconds are JVM proxies. The paired comparisons check the full route, focus label, scroll offset, listener count and pixel hash after every action.

The first Home follows Settings. Back returns from Details. The second Home follows Watchlist. Music and Stream are mode switches. The final three TV actions navigate down, open the menu and return to the same card. Scroll values are pixels except for list row and top offset. A dash in focus means no focused view in the scene.

## Android

Action|+views|-views|renders|measure|layout|bytes|objects|wall μs|CPU μs|listeners|focus|scroll|SHA-256
---|---|---|---|---|---|---|---|---|---|---|---|---|---
search|36 → 24|81 → 69|1|3|2|22203848 → 21001256|227494 → 217781|594553 → 614150|587528 → 593471|21|-|0|07742a2fe204a38ea4cad641d04ec237b8859982039deadf4921c8e951a2240b
settings|96|36|1|3|2|11153128 → 11237712|102348 → 102703|358530 → 409934|329591 → 388629|22|-|0|8e3b18361099b3caf99fab4d4a8c455caa43da8cc5cbe557ab866fbe6566df66
home|81|96|1|5|4|9928920 → 9930536|82972 → 82954|265305 → 406195|263147 → 402374|29|-|0|26c71d4bf02175487d2d730b9caac31b666bbc69217a3310b32db1413816530f
scroll|0|0|0|0|0|2736 → 2752|113 → 114|1851 → 1923|1874 → 1750|29|-|120|2ee6495468f805e6cdd90ed4d34b63c266ac1440dd7b72fe6e77cfc65a1e146e
details|28 → 16|81 → 69|1|3|2|6670984 → 5500504|55340 → 44783|254045 → 212896|246552 → 211941|11|-|0|238ad84bf4b5bc69b6b53c9b824555d7bdfc9999552ea56bf3a06c6f7160b147
back|115 → 103|28 → 16|1|3|2|15147496 → 13624824|123836 → 105413|294913 → 309234|279419 → 293554|38|-|120|5a0610678c4ee5d7bdfe77f1fa902a91579fc5e166942985cb9025158787b66b
watchlist|30 → 18|115 → 103|1|3|2|3943832 → 3020448|32868 → 25335|93008 → 95760|89280 → 95136|16|-|0|bb5b44259888a134ed2e7de207c67d3ba59ddb1109bc96706989312a6bb9b3ee
home|115 → 103|30 → 18|1|3|2|14072408 → 13318376|83194 → 98487|215856 → 233069|210544 → 230725|38|-|120|5a0610678c4ee5d7bdfe77f1fa902a91579fc5e166942985cb9025158787b66b
music|51|115|1|3|2|9555288 → 9817440|75402 → 92440|221748 → 277382|213953 → 264703|17|-|row0@60|7f39218708becc8f91049f290cca067b5600d00ddccffb583105b4c1669032f9
stream|115|51|1|3|2|13735096 → 14482392|61310 → 108244|235483 → 221534|216657 → 219887|38|-|120|5a0610678c4ee5d7bdfe77f1fa902a91579fc5e166942985cb9025158787b66b

| Total | Before | After |
|---|---:|---:|
| Added | 667 | 607 |
| Removed | 633 | 573 |
| Render | 9 | 9 |
| Measure | 29 | 29 |
| Layout | 20 | 20 |
| Bytes | 106413736 | 101936240 |
| Allocation events | 844877 | 878254 |
| Wall μs | 2535292 | 2782077 |
| CPU μs | 2438545 | 2702170 |

## Fire TV

Action|+views|-views|renders|measure|layout|bytes|objects|wall μs|CPU μs|listeners|focus|scroll|SHA-256
---|---|---|---|---|---|---|---|---|---|---|---|---|---
search|21|63|1|2|1|26097248 → 26140616|270944 → 273293|819146 → 598108|795084 → 569278|8|EditText|0|ffe6646d5638db804d9bf9c6aebc72d447ce8ae9d8e9106c2eb01c400a5d83f3
settings|79|21|1|2|1|14821416 → 14864040|152360 → 153438|728818 → 619891|688072 → 541663|16|General|0|74c727ff4b8731589519a776303ba84ddc78148e50f99aab1ea3ceeb760235bd
home|63|79|1|4|3|7927824 → 7893944|65661 → 65091|205030 → 176350|203156 → 173036|14|tv-hero:movie/1|0|28b34a376ec1c9ed39f46a31ba71f598198f1c53f88e3899b248a842e3131124
scroll|0|0|0|0|0|35360 → 35264|656 → 653|2550 → 2246|2569 → 1969|14|tv-hero:movie/1|120|e6bde3f5c57ca11d69b46a255efafb0944a8a6b2684a5360c3168b07b77658ad
details|28 → 16|63 → 51|1|2|1|9083576 → 8051312|82311 → 73989|237301 → 207186|234025 → 203175|7|play-title|0|2550986abf28c3266bbb3af0443a877f8051da1f62067daf4108e7d54afc18d5
back|99 → 87|28 → 16|1|2|1|13173664 → 12154016|105089 → 98850|293067 → 179623|276416 → 168246|24|tv-hero:movie/1|67|42f42a4e806603299e772be7bde89fb3ed46d0571ccb810d03864d1a0531d93b
watchlist|24 → 12|99 → 87|1|2|1|2762288 → 1735184|22727 → 15326|92830 → 62426|90328 → 62454|5|Browse titles|0|a365ee4d7bc407348f4c83e0bf5fcb0cf9d81643cf4e0c077f5bdd6c04b7b872
home|99 → 87|24 → 12|1|2|1|12169040 → 11599256|65050 → 86958|172451 → 182587|171827 → 181708|24|tv-hero:movie/1|67|42f42a4e806603299e772be7bde89fb3ed46d0571ccb810d03864d1a0531d93b
music|54|99|1|2|1|9402464 → 9731600|74979 → 94577|193571 → 222271|192810 → 221657|10|Albums|row0@0|c0242d471e293411ab92ca571440ff1fe576aa9d5a282ba8b4ebd11f5ac2b199
stream|99|54|1|2|1|11900272 → 12574136|50828 → 92914|202471 → 175198|202471 → 173557|24|tv-hero:movie/1|67|42f42a4e806603299e772be7bde89fb3ed46d0571ccb810d03864d1a0531d93b
down|0|0|0|0|0|2984792 → 2989848|36740 → 36743|67889 → 40494|66507 → 39584|24|catalogue:movie/3|109|782a447912dde36c0424e36ce6fe896ed664545459851b61c46308018f4ebe77
menu|41|0|0|1|1|3658688 → 3867784|18590 → 31385|85741 → 88908|65717 → 61067|35|tv-dock:home|71|308e717e864a921d8fb4db84aac6c04069b0d0ad8eec64a37b43acc482b0e82e
right|0|41|0|1|1|77808 → 77520|1523 → 1514|9632 → 14351|9573 → 14447|24|catalogue:movie/3|109|50ab50ec19a016a04ea10a2759a25d59ffe935b0e82852ef46e4c23bcc83a5dd

| Total | Before | After |
|---|---:|---:|
| Added | 607 | 559 |
| Removed | 571 | 523 |
| Render | 9 | 9 |
| Measure | 22 | 22 |
| Layout | 13 | 13 |
| Bytes | 114094440 | 111714520 |
| Allocation events | 947458 | 1024731 |
| Wall μs | 3110497 | 2569639 |
| CPU μs | 2998555 | 2411841 |
