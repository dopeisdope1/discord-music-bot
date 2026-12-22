// Questions des jeux. Pays : [code, nom, capitale].
const pays = (s) => s.trim().split("\n").map((l) => l.split("|"));

const PAYS = {
  facile: pays(`
fr|France|Paris
es|Espagne|Madrid
it|Italie|Rome
de|Allemagne|Berlin
gb|Royaume-Uni|Londres
us|États-Unis|Washington
jp|Japon|Tokyo
cn|Chine|Pékin
br|Brésil|Brasília
ca|Canada|Ottawa
pt|Portugal|Lisbonne
be|Belgique|Bruxelles
ch|Suisse|Berne
ma|Maroc|Rabat
dz|Algérie|Alger
tn|Tunisie|Tunis
ru|Russie|Moscou
gr|Grèce|Athènes
tr|Turquie|Ankara
mx|Mexique|Mexico`),
  moyen: pays(`
se|Suède|Stockholm
no|Norvège|Oslo
dk|Danemark|Copenhague
fi|Finlande|Helsinki
pl|Pologne|Varsovie
at|Autriche|Vienne
ie|Irlande|Dublin
ar|Argentine|Buenos Aires
co|Colombie|Bogota
pe|Pérou|Lima
eg|Égypte|Le Caire
sn|Sénégal|Dakar
ci|Côte d'Ivoire|Yamoussoukro
cm|Cameroun|Yaoundé
in|Inde|New Delhi
th|Thaïlande|Bangkok
vn|Viêt Nam|Hanoï
kr|Corée du Sud|Séoul
au|Australie|Canberra
hr|Croatie|Zagreb
rs|Serbie|Belgrade
ua|Ukraine|Kyiv`),
  difficile: pays(`
kz|Kazakhstan|Astana
uz|Ouzbékistan|Tachkent
mn|Mongolie|Oulan-Bator
bt|Bhoutan|Thimphou
np|Népal|Katmandou
lk|Sri Lanka|Sri Jayawardenepura Kotte
mm|Birmanie|Naypyidaw
bf|Burkina Faso|Ouagadougou
ml|Mali|Bamako
mr|Mauritanie|Nouakchott
tz|Tanzanie|Dodoma
mg|Madagascar|Antananarivo
py|Paraguay|Asuncion
uy|Uruguay|Montevideo
bo|Bolivie|Sucre
ee|Estonie|Tallinn
lv|Lettonie|Riga
lt|Lituanie|Vilnius
si|Slovénie|Ljubljana
sk|Slovaquie|Bratislava
md|Moldavie|Chisinau
am|Arménie|Erevan`),
};

// [question, bonne réponse, 3 mauvaises]
const qcm = (s) => s.trim().split("\n").map((l) => l.split("|"));
const CULTURE = {
  facile: qcm(`
Combien de côtés a un hexagone ?|6|5|7|8
Quelle planète est surnommée la planète rouge ?|Mars|Vénus|Jupiter|Saturne
Quel est le plus grand océan ?|Pacifique|Atlantique|Indien|Arctique
Qui a peint la Joconde ?|Léonard de Vinci|Picasso|Van Gogh|Michel-Ange
Combien de joueurs par équipe au football ?|11|9|10|12
Quel animal est le plus grand du monde ?|La baleine bleue|L'éléphant|La girafe|Le requin-baleine
Combien de minutes dans une journée ?|1440|1240|1640|2400
Quel gaz les plantes absorbent-elles ?|Le CO2|L'oxygène|L'azote|L'hélium`),
  moyen: qcm(`
En quelle année l'homme a-t-il marché sur la Lune ?|1969|1965|1972|1959
Quel est le symbole chimique de l'or ?|Au|Ag|Or|Fe
Qui a écrit « Les Misérables » ?|Victor Hugo|Émile Zola|Balzac|Molière
Quel est le plus long fleuve de France ?|La Loire|La Seine|Le Rhône|La Garonne
Combien d'os compte un adulte ?|206|186|226|256
En quelle année le mur de Berlin est-il tombé ?|1989|1987|1991|1985
Quelle est la planète la plus proche du Soleil ?|Mercure|Vénus|Mars|La Terre
Dans quel pays se trouve le Machu Picchu ?|Pérou|Mexique|Bolivie|Chili`),
  difficile: qcm(`
Quel élément a le numéro atomique 26 ?|Le fer|Le cuivre|Le zinc|Le nickel
En quelle année Constantinople est-elle tombée ?|1453|1492|1204|1515
Qui a composé « Les Quatre Saisons » ?|Vivaldi|Bach|Mozart|Haendel
Quel est le plus petit os du corps humain ?|L'étrier|Le marteau|L'enclume|La rotule
Quelle est la plus grande lune de Saturne ?|Titan|Europe|Ganymède|Encelade
Qui a peint « La Jeune Fille à la perle » ?|Vermeer|Rembrandt|Monet|Rubens
Quelle est la vitesse de la lumière (environ) ?|300 000 km/s|150 000 km/s|30 000 km/s|1 000 000 km/s
Quel traité a mis fin à la Première Guerre mondiale avec l'Allemagne ?|Versailles|Trianon|Utrecht|Rome`),
};

const MOTS = {
  facile: "maison chien soleil banane ballon fleur livre table pomme lapin train ecole".split(" "),
  moyen: "ordinateur montagne guitare papillon chocolat aventure fantome bibliotheque parapluie dinosaure".split(" "),
  difficile: "extraordinaire anticonformiste hippopotame architecture kaleidoscope labyrinthe metamorphose rhinoceros".split(" "),
};

module.exports = { PAYS, CULTURE, MOTS };
