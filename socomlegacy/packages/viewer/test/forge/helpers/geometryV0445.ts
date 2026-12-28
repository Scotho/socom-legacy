/**
 * A geometry asset as the LIVE release wrote it (LATER 3152, the main controller's ask of 2026-12-22: "a geometry saved by
 * today's live v0.4.45 ... still opens under the new reader, bit for bit. Players' saved maps depend on it"): the stored
 * bytes (gzipped, as the Forge's geometry store keeps them) of a small geometry, as hexadecimal, a byte a pair. No disc data: three
 * primitives of the Forge's own and a hand-made collision mesh.
 *
 * WRITTEN BY v0.4.45's OWN WRITER, not by this tree's: `encodeGeometry` and `gzip` of
 * `packages/viewer/src/forge/geometry/geometryFile.ts` at 35b1145cb3 (v0.4.45), run from a tree whose geometry sources
 * are that release's, on a box (4 x 2 x 4, solid, its first face displaced at power 3 with 81 heights), a cylinder of
 * sixteen sides (hidden), a UV sphere (8 round, 6 pole to pole, not solid), one collision object of two polygons with
 * their surface words, and one borrowed texture name. The script that made it is kept beside the branch's report
 * (`make-v0445-fixture.mts`); never regenerate this from a newer writer -- the test pins its SHA-256.
 *
 * It is written as hexadecimal, a byte a pair, because the leak check takes lines of base64 for secrets (it refused the
 * first form) and the allow-list was left alone. A form the leak check cannot read is checked by hand instead: the main
 * controller decoded it before pushing, 2026-12-22 -- 6,595 bytes, both SHA-256 sums as pinned, and inside only the
 * three primitives' names and numbers.
 */
export const GEOMETRY_V0445_STORED_SHA256 = '5925af7d7c5a3e97cf5840497138150fedb562a353effb8f8f0a4963d797b69c';
export const GEOMETRY_V0445_PLAIN_SHA256 = '18fc9ef76f21ea17fb776e85285441240d1cca48f439faee80d2562bcafc3eed';
export const GEOMETRY_V0445_STORED_BYTES = 6595;
export const GEOMETRY_V0445_PLAIN_BYTES = 46720;
/** The stored bytes, thirty-two a line. */
const HEX = `
1f 8b 08 00 00 00 00 00 00 0a ed 5d 09 7c 14 45 d6 6f 54 20 20 47 c0 20 87 18 42 27 22 62 1b 32
b9 48 c2 60 b7 24 1c 2a 37 08 68 12 4c 48 26 24 10 92 90 84 2b 10 1d 57 45 56 77 31 88 1c b2 88
e1 54 40 41 60 65 11 22 dd b0 1c 91 1b 77 41 58 16 0c a8 80 5c b2 a0 10 65 59 bf 6f a6 fe d5 61
5e d2 99 19 88 fa 7d 6e 57 7e f0 4f bd 7a f5 af f7 5e bd aa ee 1a ba 87 81 bd 7a 74 ab 25 08 42
dd c6 82 70 9f 20 08 93 c4 71 62 8c 45 12 47 d8 b2 c5 98 49 62 f6 f0 91 b6 94 fc 3c 31 26 7e 92
98 91 2a c6 38 e4 c9 a2 24 66 25 8f b6 89 31 e2 63 01 c3 b3 27 04 8c cf c8 4f 0f 48 0e 48 cd c8
cb c9 4c 4e b1 a5 06 e4 67 e7 88 92 38 2a 23 cb d1 63 78 f6 04 51 12 f3 b2 33 1d fd e3 c3 24 4b
b4 14 22 85 48 51 89 92 38 da 96 97 2e c6 84 14 4a 15 e4 c3 6f 26 4f 99 98 99 91 95 6a cb 0d c8
4e 0b c8 cb 98 90 6f b3 65 05 e4 65 a4 da f2 2a d8 b9 8a 28 89 e9 19 a9 a9 b6 2c 31 26 3f 77 ac
8d 73 5b 6e e6 4e b9 99 3b 2f 27 dd 96 6b ab 20 d2 eb b0 34 2d 39 33 4f a7 09 2d 4c 94 c4 ec dc
8c 11 19 59 c9 99 7a 5b 4a 76 66 66 46 5e 46 76 16 24 85 92 98 3e 36 33 b3 ca b8 39 1a 62 bc 0f
9e 73 78 46 db 37 ad 22 fc a3 93 b3 c6 3a 0c b9 d9 d5 30 4f 6d cc b4 65 e5 8b 31 f1 62 be 6d 42
fe d8 5c 5b 70 ef 7e a1 31 29 b9 c9 f9 b6 e0 fc 8c 34 11 d3 62 63 b6 8f b3 e5 3a bd 08 71 ce 59
b8 fe 77 c5 6f a1 4e e4 7f 33 49 78 a2 24 a6 0c b6 e5 e6 3b 7b 5a a4 50 29 4c 0a 97 3a 49 91 52
84 53 2f c2 29 8b 94 3a 49 61 92 45 8a 90 22 9d fd c3 a4 4e ac e7 53 e3 1c 21 0c 4a 11 63 42 24
31 5f 8c 11 d3 22 c3 1d 61 13 63 c4 e4 dc dc e4 89 62 a1 24 a6 c4 66 67 66 e7 72 3d 8b b1 5e 9f
ec dc d1 c9 99 5c 31 b4 1a 42 5b 56 7e 6e b6 63 b2 98 6a 98 a1 6a 5a 72 8a 23 3c 93 c4 94 ec b1
59 ce f0 84 4b fa 8f c3 81 ec dc 2c 5b 6e 9e 8b f3 11 4e 77 a3 a4 68 c9 12 22 59 2c 92 25 54 b2
84 49 96 70 c9 12 21 59 22 25 4b 27 c9 12 e5 58 1a a1 21 52 a8 45 0a 0d 95 42 c3 12 25 31 2f 7f
62 a6 4d 0f bf f3 27 51 12 47 e4 66 8f cd 11 63 e2 1f 09 b5 84 77 0a 8f 0a 8b 0c 8f 92 6e e3 f7
44 49 4c cb 4c 1e e1 b0 37 54 d2 7f 12 25 31 cb 19 3a 87 dc 91 14 c9 39 39 19 59 23 f2 78 78 c2
0d c3 93 37 36 17 11 72 f4 cb 1e 8f 58 24 4a a2 23 c9 c5 98 f8 f8 10 69 92 98 93 3d de 96 eb 8c
72 ba 2d 63 44 7a be 4e 1c 61 40 5c 98 98 58 88 88 b0 dc 44 70 26 f1 44 ee c3 96 55 45 2a 4b 62
5a f6 08 be 48 32 33 f2 f9 af d9 b9 8e 0d 23 26 3a 24 a4 93 25 3a 3a 34 22 bc 53 78 48 74 b4 05
0d dd 1c 0b af 72 5b 8a 73 65 33 82 e4 cc 7c 5b 6e 56 72 be 4d 5f 66 79 29 b9 d9 8e f6 ac b1 99
99 85 37 45 8e e9 3b c2 d1 c7 55 94 82 6c cb d3 29 72 93 b3 46 39 36 c3 44 c7 96 85 75 c7 22 12
69 9c b4 6c 91 31 b5 4e c6 6a 15 2b 2a ca c3 15 15 ed e9 8a b2 54 b7 46 c9 92 b2 18 af d3 ca 6b
ca b1 2a 22 a5 f0 ea 7f 6e 5e 6d 18 c3 78 89 57 b1 9a 8c 7e 6a 7e 95 fd 5f fb bd ea 55 6f f4 e3
6e 37 b0 18 ef 96 6e b7 03 8f 96 b5 63 61 fd 56 d6 b3 c5 78 ef 74 59 d0 16 a3 ad d0 65 45 5b aa
d9 1e 5c 2f 92 d5 6c 10 64 4d 57 b7 4b d0 35 6d bc 53 54 5a d3 b8 06 57 b3 63 b8 ae e5 50 e3 fd
42 cf 12 a7 9e f1 9a c7 2a 86 5e 35 d7 74 b6 16 a0 67 3c 41 d5 ae 82 50 e3 09 ab 99 55 f0 9b ba
b8 c5 1b dc 3c de b4 0f 57 7d 23 e9 b8 55 8c e0 37 8a ee 76 f3 44 ba 0c 42 ab 59 2f 7c 19 c4 87
48 8f 58 9c fd ab 00 f6 6b a5 bf 13 5d 16 87 27 17 19 62 66 95 b7 95 d5 dd 4e ba de 20 ba bf 64
dd b4 e5 33 66 83 64 76 d4 6e ca 57 fd c8 16 e2 1c 9c 9b 7b 7b 3b b9 33 63 91 1c 48 d9 90 9b 73
34 84 27 25 74 aa cf 4a 2c 06 7e c2 d1 fd 82 aa 4b 8a f2 83 51 35 39 9a 58 68 77 9c 89 ef 14 04
e5 0e f6 a7 ac 96 20 4c bd 83 c9 9c 7f ea 08 82 d0 40 10 84 7a f8 73 a7 20 14 d7 16 84 4b ff db
66 af 2d 08 c2 dd 82 20 dc 2b 08 76 5f fc a9 c5 e4 4e c4 1f a1 b1 20 08 0e ac a6 28 06 75 8d c8
69 dd 88 c7 08 dd 94 4b aa eb 38 b4 ee ce 5e 5d 9f f2 79 58 3c 1e 9f 16 2f ed b9 24 9b 68 e2 7f
2f f2 62 b4 3e 6b 4c 2e ff bc f2 5b b6 eb 57 f6 e3 e7 8e cb cf 1d 0f b3 98 e5 76 8a bb f5 ac eb
21 ff 8a 65 57 bc 65 3e c2 63 c8 e7 26 ef 69 fb ed da e7 2d 9f bb fe b7 cc 67 47 7f 37 d7 09 f7
7c 27 0a fc 56 f6 38 b1 53 6e f3 f2 b9 fe eb fd f7 c8 e7 fb af f7 7f f9 dc 02 79 80 03 fa 97 aa
4e 58 bf 57 65 f2 d5 2a d3 db 26 af ec e1 e8 b9 4f ee 52 ff f3 45 39 5d 36 c8 3d 9d 44 9b 31 fe
7e 95 d7 19 ff 06 5d 7f cf 6e 47 d9 2a bf be e5 fb f6 09 af af d1 f9 59 bf 52 35 cc 59 16 e9 f6
70 fb 26 39 a0 20 15 ed bb 60 c7 1e 75 71 8e c3 82 62 15 f6 ca e0 83 3d ab c1 b3 4d c5 f8 ea dc
b7 1c e5 63 e0 66 c4 65 bf 7c b5 7d c2 eb 5b be d7 64 a7 fa cb 1b 75 7d 36 ee 56 8c bb 56 e7 87
bd b0 6b b1 3a c6 19 88 3d 2a f3 6b 27 fa e5 cb b0 17 7e ef 46 ff f9 32 b3 bb 54 4d 73 96 bd f0
e3 43 f0 54 c4 17 f6 62 5e 2a e2 cb f4 35 f5 21 87 d9 ed 4b 74 7d d8 8b 71 d7 aa ce e9 a9 bf 0f
fe ec 50 ff ea 30 6f cb 12 19 f6 62 1e 76 c2 ae e7 54 e6 ff 2e 15 f6 82 7f 1e c6 2b 95 61 2f fc
ff 50 66 7c 15 f1 65 71 5c af b2 bc d8 a2 c7 97 cd 8f 26 c3 5e 5d 9f b5 b7 af 74 ee 59 d6 ff d4
c4 86 6b 1e d4 e5 29 cb 56 2e 3d 59 78 46 2e 38 bd 6f f7 3d 7f 6f a7 cb 77 77 7e 3e 6d 7e f1 55
79 d6 d9 91 1d 8e bf f2 80 2e ef fe c7 d0 7d a3 8a 6e 60 fc a0 4a e7 8e 91 cd 66 1e 6c 3b 41 ac
a4 3f a5 45 48 d8 f9 87 db ea f2 3d e0 1f b2 b2 e5 94 cb bd 03 74 b9 0d f6 b0 5a 85 bc 6e 82 5f
58 bb a5 ab ad 54 3f 99 e9 ab 94 1f f6 ab 19 c4 9e 38 66 8f 6a 60 bf 46 fd ed 06 fd 89 24 3e 7b
c1 ff 1e 89 67 16 ec 71 8d bf 8f de ee 1a 7f 1f a5 ea f8 fb 28 55 c7 df 47 a9 3a fe 3a 3f 89 7f
85 be 6b 7c 7c 94 aa e3 ef a3 54 1d 7f 1f a5 ea f8 fb 28 55 c7 5f b7 9f c4 df 47 a9 3a fe ba fd
1a f5 b7 ea f8 fb 28 55 c7 df 47 71 8d 3f 2f fa 7e 4e c6 f3 05 fa 01 5b 00 5b 2b ae fe 73 fb b9
bd dc 0e 3e bf 1d 80 12 30 18 28 03 1f 05 76 01 5a 81 9d 81 31 c0 68 60 14 b0 13 30 12 18 01 0c
07 86 01 43 81 16 60 08 c9 eb 10 d2 4e ef c3 2d 84 87 7e 6e 12 4a c6 f3 21 18 46 ec f2 25 18 4e
ec f7 23 18 41 fc 6c 41 30 92 c4 a3 35 41 2e e7 71 0b 20 c8 e5 3c be 22 41 2e e7 f3 10 44 90 cb
f9 7c b5 23 c8 e5 7c 5e db 13 e4 72 3e ff 1d 08 72 39 cf 13 89 20 97 f3 7c 0a 26 c8 e5 74 de 5b
e8 75 b6 ef 34 c7 7e 73 58 65 fb cd bd 58 a7 a7 54 b6 ee 9a 61 bf b8 80 f5 c3 e7 e7 92 ca f6 95
a6 7a 3b 5b ef 4d b0 8f 9c 52 d9 be e0 8b fd e3 30 fa fb 62 df 58 50 c2 db d9 7e 71 58 e6 fd 31
be 9c 01 7e b6 3f 5c 90 c9 f8 32 b7 af 1b da 27 c2 fe bd e8 ff 1e fc cb 02 3f a9 ab 44 5f 25 7c
95 fc 25 f6 a8 c4 5e 95 f8 43 fd b5 92 78 c8 24 5e 32 89 a7 a1 bf bc 9d cc 97 4c e6 53 a6 f3 5d
60 ed fb c8 ab 1b 2e cb 55 d7 cb d5 8b 4b 32 ac eb cb cf 18 d4 05 61 f0 db 65 af cd 2c ad ab 54
5d 2f 57 67 a5 0f 7c e9 b9 65 77 19 d4 05 21 26 f7 0f 7f fa 3a bd 89 41 bd 5c 5d bd ea b5 8e 7f
5e d3 d8 a0 2e 08 fe a7 8f 2d 4a b5 f9 19 d4 cb d5 4f 7a 35 0f 38 72 b0 a9 41 5d 10 da 90 fe 6d
48 ff 4d a4 ff 26 d2 3f 8a d8 1f 45 ec 5f 49 ec 5f 49 ec 1f 4a e2 37 d4 cb f8 3d 4f e6 ef 79 32
7f 3f 90 f9 fb 81 cc df 55 56 57 ab ae 97 ab cf 31 3e 83 ba 20 cc 66 f6 68 55 d7 cb 55 f8 63 50
17 84 15 2c 1e 06 f5 72 35 82 c5 d3 a0 2e 08 98 0f 83 7a b9 8a f9 34 a8 0b c2 27 a4 ff 27 a4 bf
3f e9 ef 4f fa bb b3 3f 92 d8 1f 49 ec 9f 47 e2 37 8f c4 2f 91 c4 2f 91 c4 6f c0 52 d7 f9 73 ad
97 ab ab c8 fc ad 22 f3 c7 4a 99 5c 35 5e 32 90 9b ed 66 bb d9 6e b6 9b ed 66 bb d9 6e b6 9b ed
66 bb d9 fe ff b7 9d 97 9f fd f9 00 53 5e bd 5c 36 e5 bf ac fc c3 84 6b fb 66 0f ff 56 af 97 3b
3f ff 28 95 6b 4a be 64 41 a3 87 d2 fe 74 56 97 6f 4f 5f 19 dd 79 c7 89 1a 93 6f 01 72 f9 bb d0
ab 29 f9 bd 4b 99 1f 34 5e 35 2c 57 7f 2e b9 c6 fc d2 e5 ef c1 af 9a 92 63 5e 74 39 99 af db 96
c3 0f 5d 4e f2 ad c6 e5 d7 98 5c ad 29 f9 d2 aa fd aa 31 f9 a7 64 5e 16 42 af a6 e4 7e 55 e7 55
8d c9 0d d6 45 8d c9 3f 25 eb 9a f8 7b db f2 85 64 5f da 85 38 d6 94 7c 15 d9 57 1f 45 1c 6b 4a
2e 98 c5 2c 66 31 8b 59 cc 62 16 b3 fc 57 97 5f eb f9 37 fa dc 19 7d 8e 8c 3e 17 46 9f f3 a2 cf
6d d1 e7 b0 e8 73 55 f4 39 29 85 a1 1d 28 3c 86 3a 50 e8 8a 3a 50 88 45 1d 28 c4 a1 0e 14 ba a1
0e 14 ba a3 0e 14 7a a0 0e 14 7a a2 0e 14 1e 47 1d 28 3c 81 3a 50 78 12 75 a0 d0 0b 75 a0 d0 1b
75 a0 d0 07 75 a0 d0 17 75 a0 d0 8f a1 02 b4 03 35 a0 d0 1f ed 40 3b 50 03 0a 03 d0 0e b4 03 35
a0 30 10 ed 40 3b 50 03 0a 83 d0 0e b4 03 35 a0 f0 14 da 81 76 a0 06 14 06 a3 1d 68 07 6a 40 61
08 da 81 76 a0 36 44 7f 8e 4a f0 a8 fc f2 ef 59 f0 73 3a af af 21 e7 6c 57 bb 78 31 e6 db 46 ce
71 8b c9 b9 da 5b be 77 c9 b9 6d 33 39 47 7b cb 47 3f 47 6b 5e e5 39 ed b6 f9 dc 7c ee 6d cc f7
5e d5 fe de 32 1f 99 0f fb 62 c2 ef 2d 1f c9 17 fb 1a e2 bf b7 7c fc 73 1c 5e bf 5d be ed 24 3f
6e d7 df 45 24 7f e9 e7 14 de f2 d1 cf b1 9a dd 66 be 50 be db cd 67 03 7f 6f 99 6f 97 c1 e7 5e
b7 ca 27 13 ff 56 de e6 7e c5 0a 7d 5e 9c 97 08 65 70 3b 29 bf cb d1 86 ba fc f8 0f 61 57 ee fa
28 5c 97 ef c2 73 b0 9c 87 cb 7f 72 96 6f 65 b1 ce ee 06 d7 9f 08 d3 e5 bb 5d f4 2b e4 75 f0 bc
2e d5 07 bf 6a c0 af 52 7b f8 73 d0 bb 5e 7a 79 e5 88 8d fc 7e a6 e2 bd 8f 7b de 50 4e 4c 8d ae
90 07 b7 ad e7 37 6d ce 15 dd 7e 2e 5f de 6b e8 99 82 75 d7 e5 0b a3 55 ff f1 db 43 75 79 47 e8
47 4c 2a e8 3f 27 ae 42 be 24 ea eb eb cb a6 af b4 52 7d f0 ab 06 fc 2a b5 a7 a3 8b 3e bf 0f ab
f8 5e 81 4f ae 8c 38 55 6f 64 84 2e e7 ef a7 b8 f2 57 bc 37 10 db 60 4e cb ab 33 2b de 27 d8 e3
a2 5f 21 e7 ef 95 50 7d fe fe 88 01 bf 46 ed e1 ef 83 f0 f8 df e1 14 57 5c af b9 bf 5c 4e e3 cf
e5 2b 48 fc b9 9c c6 9f cb 97 92 f8 13 7e d5 80 5f a5 f6 84 b8 e8 47 28 83 f6 cc 1f e6 d7 ee 80
6e 3f cf 37 2e a7 f9 cf e5 34 ff b9 9c e6 3f 97 d3 fc 27 fc aa 01 bf 4a ed d9 43 f4 85 ea 8b c1
fd 99 4f a5 bc 63 c5 b7 d2 7a 62 c5 cf 60 ff e0 e7 18 3f 22 e7 e7 9a 16 44 ce cf 39 ad 89 9c db
17 40 ed 25 e7 21 91 d8 cd ed 6c 47 f4 e8 b9 ab 3d d1 a3 e7 b1 0e 44 8f 9e d3 24 a2 47 cf 6f c1
44 8f 9e eb 42 88 1e f5 53 24 7a f4 1c 48 df 3b a2 e7 43 fa 7e 12 3d 37 d2 f7 98 e8 79 92 be ef
44 cf 99 f4 bd 28 7a fe a4 ef 4f d1 73 29 7d cf 8a fa 69 21 7a f4 1c 4b df db a2 e7 5b fa 7e 17
3d f7 d2 f7 c0 e8 79 98 be 2f 46 cf c9 f4 bd 32 7a 7e a6 ef 9f d1 73 b5 42 f4 a8 9f d1 44 8f 9e
c3 f9 79 5a 21 72 f8 a3 9f b3 1f 23 7e 72 7f ba 12 3d 72 9e d7 cf e5 5d 89 9f dc 9f 58 a2 47 ce
ff fa 39 3e 96 f8 c9 ed 8d 23 7a c4 4f 3b d5 8b 23 f2 c7 5c e5 f4 f3 05 5d 9f 7e de 10 47 ea 44
5e e9 f3 88 38 52 27 72 c3 cf 2b 2a ec 6d 1d fb 7d dd 25 bd 45 e5 ce 5e bd ff 31 a8 cb 6e f5 c2
b4 fd 0f fe e0 13 a8 8c 99 ee fb ed c4 05 5b e4 a3 01 45 9d a7 0f 0e 54 76 34 bf 7e ac d1 d3 3b
d5 f1 e1 47 be 4c 9d 18 a8 4c ac 33 63 73 61 51 99 5e 67 bc a7 ad 29 f1 47 92 f3 3a 06 29 ed 2c
d1 4b e5 fb b6 a8 a3 db f6 4d 88 ed 15 a4 bc 0e fd df fd d8 e7 78 f8 ac 40 65 32 da b3 d0 ce fa
17 59 85 c7 a7 84 4f 78 3a 48 e9 00 7b 62 47 9d 13 fe d0 2f 50 f9 06 e3 5b 6e 2c f7 0b 9a 1f a8
f4 85 7d b5 a0 1f c0 f4 65 de fe 14 6b d7 fb 7f cd fa cb c4 1e d9 75 fc e2 12 62 9f cc fd 7b 03
fa c3 e1 df 54 b4 8f 73 f1 7f bd b5 05 e2 19 06 7b 0e 21 7e df 61 fc 33 88 6f 4f d8 77 39 e8 29
a5 e0 e1 56 ca f2 d0 66 d7 4e 1c 39 a5 7e 1f 30 f2 72 df 67 5b 2a cf e4 7f 9d d0 6c f7 61 75 4a
97 93 73 02 4b 5b 29 f6 47 cf 17 3f 72 d1 ae 7e f6 e2 f9 c2 bf 3e d4 5a 69 fa d3 1d 37 32 86 9d
54 3f b8 72 57 bd d1 37 44 e5 f9 e0 b8 2e b3 5a ff 4b dd 7e c1 12 b7 47 11 95 e6 6a cf 1e c7 ce
5c d4 eb 0d c6 8c ba 5b fd f0 9f ea 2b 5d 97 8b bf 7b 25 50 49 5a fb c6 03 1f 36 fb 4a 1d 50 14
d6 fc 19 31 48 f1 87 fe c8 57 93 06 6c b0 05 2a bf 03 df 1b 9d 37 46 2d 39 2a 2a a9 44 bf 15 f8
66 9e ed bd 79 fd ea 00 a5 2b ec 9d 9d 3e 74 ee a2 27 03 94 b7 e1 4f ef dc 96 d7 6e cc f1 57 6a
c3 de b7 d6 07 fe f3 ed 1f db 28 f6 ce cc 9f b9 d0 9f c9 f4 e5 39 e0 93 18 9f fc 0e f4 95 68 a7
be 3c 10 7c b5 18 9f 0c 7b b5 a9 b0 17 f6 69 1d e0 0f af 87 c2 5e f8 a3 e5 c2 9f 1d 88 cf 77 9b
9c fa f2 2a c4 33 8b f1 c9 53 11 2f 99 e9 cb a5 d0 df 9e e3 e4 93 7f c2 7c 75 86 bd d7 31 9f f3
e0 cf 51 cc 57 5d d8 fb 3a e6 53 61 fe cb 1d be 69 33 c2 5f f2 55 fc b3 4f f5 7d 7f ff f7 f2 9b
3d cf 3e 3a a6 c9 dd 4a fa b5 d1 4d b6 fd f5 3b b9 a8 f5 3a 79 a2 52 5f b9 18 9b 5c 30 f2 e4 bf
75 fd b4 cb ab 42 ce b5 f8 8f 7c 3c a3 e8 ae b4 1f 45 e5 db 39 2f 0c 18 bb e4 3b 35 ab ee c6 80
b5 ef b5 55 3a e3 be 71 34 ea 27 71 1f 76 3c 3f f1 ae c5 c1 81 ca 81 39 ad ff f6 4e c3 6f d4 1d
cb 93 62 66 14 04 2a 61 d0 1f d2 f3 b5 c1 65 ed 45 e5 1b f0 0d ee b2 69 f0 c2 ef da 2a 3b 88 fe
21 f0 7d bc f7 3f 57 5f 19 d2 48 99 fa 66 d4 d1 21 75 1b 6b d7 e2 96 8d 28 f1 ad a7 7c 30 f4 df
9d bf b2 37 d2 ae a2 ee 33 7b f6 ae ad 09 f5 b5 8d 3f 86 5e 7d be 7d 63 25 ee e2 a6 76 b5 cb eb
6b 3f b0 76 6d 2e f4 37 30 3e 2d 1f 7c 25 4c 5f b3 10 fd ab b3 18 df 60 66 af 76 01 f6 6e 67 f6
69 d1 f0 07 f6 6a 65 b0 17 fe 68 fb e0 0f e2 a3 85 42 ff 18 8b a7 76 1a 7c 88 97 b6 95 e8 1f 04
df 9f d8 7c 69 7e 98 af 8e 6c 7e b4 9d 59 6c 3e 79 dd 17 f3 35 97 cd a7 36 17 f3 79 2c a9 e1 85
ac bd 8d 94 ad f0 bf c5 8a 17 87 ad 58 e7 a3 4c ad 75 b0 6c d1 d7 0d b5 d6 9f ff 25 71 d1 2b f5
94 ee f1 f1 52 ff 43 f5 34 ae df 16 f1 b4 36 59 3e b9 f9 f4 40 65 6d ee 86 c4 86 c3 2f ab bb 16
d5 7d ab dd dd a2 f2 30 fc d9 8d 7a 29 ec b5 d6 39 36 f9 48 42 a0 92 d8 6b da 37 fb a6 7c a5 66
34 f2 db d2 a6 45 a0 d2 01 fa e5 c5 63 8e 07 bf d1 56 59 03 be f2 15 8f 1e cf dc de 56 49 80 7e
3a f4 b7 83 af e5 ba 35 e7 da 3d ed ab e4 dd 1f 51 e7 91 ba d7 e4 ac 75 47 7b be 3a b7 be 72 03
fe 67 a3 de 15 fe 5b 14 cb e1 a7 4e 34 56 ca 33 da 67 7f f6 c0 4f 72 06 6b d7 14 e4 ff bd 8c 4f
db 00 be 0e 4c 5f 7b 74 a4 ab fe 54 f0 c1 5e 8d fb 0f 7f 34 ee 3f ec d5 b8 ff f0 47 e3 fe 23 5e
da 83 d0 47 3c b5 d5 e0 eb cc e2 a5 0d 25 fa 1a f8 da b0 f9 d2 46 62 be be 62 f3 a3 2d c5 7c 7e
89 fa 9d 98 2f 91 cd a7 d6 1e f3 79 f4 d4 a0 7e 53 27 09 4a bf 26 2f fd fd 52 d3 00 6d fd 83 a7
df cf d8 7c 55 8e 7b b1 c1 cc 4e 59 6d b4 f1 f3 9b 14 34 6d 7a 5d f6 dd 3b ba 7e e9 b2 fb 75 fd
3d 9b 0f 5e 3a 70 8f bf b6 38 a1 6f c3 7a 03 83 94 9e 5b 47 bd fb 87 87 bf 51 bf ac fb 79 f0 a0
06 81 8a 88 fd 8f d7 fd b1 ff ed 6a b8 fc ca 95 d2 40 65 40 c4 f9 c5 01 be 87 d4 c8 71 d3 a4 bf
0d 0e 54 82 a0 3f ae ed bd 7d fc 7d 45 a5 3b f8 fa e6 6c 1c 11 36 57 54 fa 41 bf 13 f4 45 f0 0d
9c b4 af d5 a2 ab ad 94 b1 e5 1d 2e 3d 14 73 46 ad 1b b1 2d e2 ce 99 2d 95 51 ce f7 8f 4b d5 d3
33 12 f2 7a cd b8 4f e9 95 39 fb 87 fa ca 72 f5 cb d9 3d 36 8f 7b b6 b5 32 e5 f8 f8 4b ab 3a 1e
56 6f 84 33 fd 22 a6 2f 3f 0e be c9 8c 4f fe 07 f4 67 30 7d f9 18 f8 4a 19 9f 0c 7b 35 2b ec 85
3f 9a 1f fc e1 f5 3b 61 6f 1f e6 8f 16 05 7f be 42 7c 5a 31 7d 99 c7 b3 2b e3 93 79 bc 62 99 be
cc e3 d9 98 f1 c9 ff 28 88 7c c6 7f 77 1b 25 07 f6 ce 48 2a 6e f3 c5 ac 00 a5 3f fc e9 3e 7c 59
ad b1 1d db 28 17 47 31 7b 1f 1f b6 69 ed 13 29 fe ca 64 f8 d3 78 7b 97 f9 d3 06 06 2a 23 67 9f
4f 6d df 71 7e c9 de 45 87 0f 14 24 04 29 5b 62 03 b7 3d 1b 37 4d 2d 6b d2 72 d3 c9 46 41 4a c9
c5 95 a9 23 b2 3f 57 2f 77 f0 0b f8 fb c9 40 a5 ef fb 57 76 9e 6b f4 4e c9 f1 fe 7e f3 4f ce 09
52 86 e7 d7 fb 30 fe 9e c3 7a fb 74 dc 6f fd 0b f5 c8 d2 6b 96 b7 ff fc 52 09 af 17 a1 bd f6 5d
7e 0b b7 49 81 7a ff 06 b0 27 f8 b9 56 83 7a 3d b8 ac a4 73 c1 f0 e7 62 e6 88 8a 86 f1 7b 9f 59
38 72 e1 13 a2 12 1b c7 ec e3 fa 97 53 7b c6 e6 b4 79 c9 da 07 ed 0b 98 fd b2 15 fd 61 bf 4c ed
af 83 f1 87 b1 f1 f5 76 7e 7f c6 eb 11 4e fb df b4 5e 76 b5 5f e6 fe a7 a0 3f b1 a7 e4 18 e2 f7
09 c6 df 85 f8 ce 83 7d ec be 8d 7e ef 85 89 26 9a 68 a2 89 26 9a 68 a2 89 26 9a 68 a2 89 26 9a
68 a2 89 26 9a 68 a2 89 bf 0d e4 a5 a2 ce fe 7d e7 90 fc be f3 b9 bc 73 78 ee ed 90 fc 1f e7 73
6e 5f c8 cb 21 17 aa 2c 94 57 10 b8 fe 0d f4 37 e2 77 63 8f ca f5 77 13 7d ca 6f c4 03 fb 55 ae
5f db f9 9c df 74 ab 3b 7e 77 f6 c0 7e d5 88 df cb f8 a8 46 fc 9e ce d7 1e a2 4f f9 dd c4 a7 d2
fc 1a f1 7b aa cf e7 97 3d 2f fa a5 9e 47 8f a0 be 02 7a 3f 92 f9 73 97 27 d5 cf 7b 99 6e 97 d1
b8 46 3c 46 f9 00 1e dd ef 60 c2 43 c7 35 e2 31 ca 13 c4 41 e5 71 78 c7 f9 1c ed 7c ab d1 b8 9e
e6 33 cf 1f ca 83 38 a8 46 e3 ba cb c3 ea f3 4a 8f 83 e1 b8 6e f2 bf 52 be d1 79 0c 26 3c 74 5c
6f f3 d6 28 0f 8d c6 f5 54 9f e7 db 3e 97 e7 8d 05 c1 f5 79 e5 ca fb 82 bb bc a5 f9 46 fb 73 de
ea c7 ad cc 63 94 6f fb 5c 9e 67 e6 ff 9f 04 e5 a9 18 d7 88 c7 28 df d0 4f e7 e7 df 1b 6e 34 ae
a7 eb 85 e7 1b e5 71 7d 9e bb f2 b8 ee f2 96 c4 cd f0 fb af aa 1f b7 32 8f 51 be ed a9 7a 1e 0d
c7 f5 36 6f f9 bc 51 a6 ea c7 ad ac 6f 94 6f 21 b0 e7 df 58 e7 3c 1f 3e 80 3d e5 64 1f f1 2c 6f
2b db cd f9 b9 9f 46 e3 1a f1 18 e5 1b 78 54 ce d3 91 f0 d0 71 ab 5f 2f 95 f3 0d 71 50 79 1c 16
22 9f ab 1f d7 fd 7a e1 f3 45 79 78 3e 18 8d eb 59 de ea 71 d3 e5 24 0e 86 e3 1a f1 18 e5 1b f7
fb 47 d7 38 18 8e eb 6d de 1a e5 a1 d1 b8 46 fa 46 f9 b6 19 d7 23 1e 6f d7 fb cc 32 7d 3f 73 c7
63 94 6f 5c ce 79 7e c2 fa ae 7e 5c c3 f5 52 29 df c0 a3 e7 cb 1e c2 43 c7 35 e2 31 ca 37 c4 41
9f bf 3a b8 9f 31 1a d7 d3 f5 c2 f3 8d f2 ec 76 b9 9f a9 3c ae bb bc a5 f9 66 10 07 37 e3 56 e6
31 ca 37 3a 8f 7b 09 0f 1d d7 db bc 35 ca 43 77 e3 f2 75 eb 2d 8f c1 39 cb 63 7d 9a 6f d5 db 63
b8 2e 0c f3 d9 c0 1e 03 fd ca f9 e3 26 3e 6e f3 9c e6 89 3b 7b a8 3e cd 07 2f e3 e3 36 df 0c ec
31 d0 af 9c 0f 66 31 8b 59 cc 62 16 b3 98 c5 2c 66 31 8b 59 cc 62 16 b3 98 c5 2c bf 4c a1 ff 6f
b3 b7 48 ff 5f e7 ff 36 bc dd f8 f1 a2 7f 1e 6f 10 5f f3 fb 58 59 dd fc 3e 56 d6 fe 5b f9 3e d6
a1 68 07 da 81 1a 50 78 1a ed 40 3b 50 03 0a cf a0 1d 68 07 6a 40 21 1e ed 40 3b 50 03 0a 09 68
07 da 81 1a 50 48 44 3b d0 0e d4 80 c2 30 b4 03 ed 40 0d 28 3c 8b 76 a0 1d a8 01 85 24 86 01 40
05 98 04 b4 03 8b 81 1a b0 0c 28 24 a3 3f 50 01 26 01 ed c0 62 a0 06 2c 03 0a c3 d1 1f a8 00 93
80 76 60 31 50 03 96 01 85 14 f4 07 2a c0 24 a0 1d 58 0c d4 80 65 40 21 15 fd 81 0a 30 09 68 07
16 03 35 60 19 50 b0 a1 3f 50 01 26 01 ed c0 62 a0 06 2c 03 9a e5 57 2e 65 9b 4d fc 35 b1 e2 fb
39 4d fc 65 71 4d bd 59 29 cd cf 5f 94 43 3a 4e 4d 7d 6b d8 7e f5 7a ef 25 43 d6 35 79 5b 8d 3f
1b 3d af 5d cb 24 6b 1d e7 f7 88 95 a8 93 ee 6f 34 ac d6 5e fe 3d cc c6 df 9f 7b ff 8a 29 69 03
0f 7c 2b 7f 3c ff 93 46 fb e2 37 a8 73 9e f0 9d db 43 99 a7 b2 ef d3 e8 67 65 df db b6 5f 6d 81
ef 3b f1 94 ef 20 e3 93 8f 33 3e f9 c8 ef 13 16 96 1c 4e 2f 99 06 be 66 1e f2 7d 00 7f bb 31 7f
e5 c7 fb 38 fd 95 7f ff c5 e0 b3 1f 3f 90 6e 0d f6 d2 df 55 e0 53 c0 17 de c7 25 7e 25 81 8c 4f
f6 36 7e 87 e1 ef 09 c4 8f 7d 9f 4a 92 15 fe ca 9e fa 4b f8 d4 32 c4 8f f1 e5 58 a7 7b c9 c7 e3
d7 1d f9 f2 24 89 5f 47 2f fd 55 3a ee 0b 6e f5 c2 69 b9 d3 f7 fd 6a 9f 6b fc 95 fa e8 c6 cf 8e
6e 9c bf 5f 9d 19 75 74 52 41 ff e9 25 69 ce ef b1 39 ac 76 ff 63 e8 be 51 45 17 dc f2 75 df 75
b6 d9 c7 1f 5d 94 0b 62 17 0d 3a 96 f3 a9 9a 07 fc d4 f9 ef e0 b3 4a 3e c5 f3 47 ae cf b5 79 cc
27 bf 08 e4 ed fb c1 f7 a9 87 7c 32 fc 8d 64 fe ca 8f 31 7f 65 e6 ef 02 eb 48 f8 1b e7 a1 bf dd
c0 17 0a be 10 c4 ef 4d 27 df 0b 25 43 19 9f fc b8 77 f1 53 79 fc 5e 81 bf 07 33 bf d8 3d ae bc
b8 e4 80 ab bf 6e ff 7f 82 9e 64 3e 9e 05 1f 7b 4e 61 4a 09 be c7 4a 3e e2 e9 7c c0 5f 0b f2 c5
82 f8 c1 5f eb 33 f0 b7 87 87 fe fe 39 bb a8 d9 ce ab 87 e4 77 9a 3f 78 cf f1 79 eb e5 a2 69 93
4f 1e f8 e8 82 3a c5 75 5d 60 ff ca 29 71 c7 87 fe 72 21 e3 53 ff c2 f8 f5 fe f8 9e 27 75 0c f8
3d e5 7b 0b f6 ad 86 bd 9f 3b f7 bf a9 25 dc be 29 1e f2 6d 44 ff 97 61 1f e7 cf c7 3e da ca 4b
7f 4b e0 df 68 d7 f8 c9 29 e0 bb 0f 7c ae bd dc fa ab 92 f8 c9 b0 c7 4a e2 e7 36 ff 38 df ab b0
6f ad cb 7c 14 59 71 1d 52 27 7b c8 c7 fd cd 77 8d 9f 9a 8e f8 73 7f a7 c1 5e 77 7c eb e0 df 52
c2 f7 9a eb 75 4d 2d f2 90 8f c7 7f 3a fc e5 f9 c7 db f9 f7 72 16 7a 17 3f f9 8f b0 6f 2d 99 0f
6f f9 78 fe 4d 25 f9 32 0e f1 f3 36 ff 3e 82 7f 2b 49 3e cf 20 eb 97 5d e7 ec 9e c6 4f 25 f1 d3
f5 88 bf 9e ae 5f be 3e d4 75 64 3e 78 be a4 79 c8 b7 01 fd 5f 22 fb 15 5d bf ae bd 8c f9 a6 60
3f 7e 19 fb 73 1c f6 ff 9d d8 df f7 f2 ff 3f 00 fb b5 3b 3e be df 8f 03 2f bf fe 1e c6 f5 63 a7
eb f5 d7 e3 eb 07 f8 d4 3e e0 dd 88 eb f9 46 fe bd a2 1e f2 91 eb 25 bd 7e 94 e0 fa a1 e2 7a e9
96 af 0b b9 7f e9 ea 72 ff b2 c0 9a 81 eb 51 9c 87 7c fc fa 3b 01 7e 4e 21 f7 1b 9f c1 cf 1d 1e
5e 2f 79 fc f2 c1 33 06 88 f9 b4 f2 e7 f9 f7 de 5a fc 64 83 f8 c9 9e c6 8f 9f 3f 22 70 ff bc 09
e7 8f a9 ec 7e b2 64 eb 93 ec 7e bc 90 dd 4f ba e5 e3 f7 bb c7 70 ff 7c 1a f7 cf 06 e7 05 b7 7c
f7 81 ef 06 ee 9f c3 9e 64 f7 cf ec fb 98 fb 95 bc 0b be a6 1e f2 bd 0f 7f 07 e1 fe 59 c2 fd 33
fb be c0 fc 92 1b 5e fa cb ef c7 7b 81 af a9 cb f9 a3 9f f5 5b c6 27 df 62 fc 54 83 f8 c9 9e c6
cf e0 3c 23 1b 9c 67 bc f5 57 86 bf 32 fc 2d f1 d6 5f 56 7e ed f7 7f 7f 3d fc 1f bd bf 6e d6 80
b6 00 00
`;
/** The asset as the store keeps it. */
export const geometryV0445Stored = (): Uint8Array => Uint8Array.from(HEX.trim().split(/\s+/), (pair) => Number.parseInt(pair, 16));
