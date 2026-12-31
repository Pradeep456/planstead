import type { Profile } from './types.ts'

// Registration and fixtures are annotations on the two 1240 px base-plan sheets.
// No precalculated wall meshes are stored here. Optional windows are filled,
// the two-car garage is used, and the optional exterior deck is omitted.
export const newberry: Profile = {
  info: {
    tourVersion: 2,
    name: 'Newberry',
    sqft: 2391,
    beds: 3,
    baths: 2.5,
    rooms: [
      { label: 'Gathering Room', value: '17′2″ × 15′11″' },
      { label: 'Flex', value: '10′10″ × 11′9″' },
      { label: 'Garage', value: '19′9″ × 21′6″' },
      { label: 'Owner’s Suite', value: '14′5″ × 15′11″' },
      { label: 'Bedroom 2', value: '14′0″ × 11′3″' },
      { label: 'Bedroom 3', value: '12′7″ × 11′2″' }
    ],
    modelNote: 'Base design with two floors, a loft and a two-car garage. Wall lines follow the published drawings. ' +
      'The first floor uses the listed 9 ft ceiling. Upstairs height (8 ft), openings, steps, furnishings and finishes are estimates. ' +
      'Use the floor switch to move between levels. The optional deck, fourth bedroom and basement are excluded.'
  },
  levels: [
    {
      label: 'First floor', height: 9, pixelsPerFoot: 15.86,
      slabs: [[314,366,918,811], [314,811,637,1096], [732,811,918,938]],
      tile: [[498,629,638,725], [318,628,499,749]],
      garage: [316,748,635,1094],
      stairs: [735,624,913,741],
      openings: [
        ['window',377,366,425,371], ['slider',534,366,629,371],
        ['window',711,366,758,371], ['window',764,366,812,371], ['window',818,366,865,371],
        ['closed',913,561,918,609], ['window',314,687,319,734],
        ['window',774,933,822,938], ['window',828,933,875,938],
        ['entry',661,806,708,811], ['garage',349,1091,603,1096],
        ['door',352,635,357,666],
        ['door',365,746,407,751], ['door',583,676,588,714],
        ['door',588,662,631,667], ['door',442,625,522,630]
      ],
      rooms: [
        ['Foyer',685,776,703,400],
        ['Gathering Room',646,584,812,467],
        ['Café',651,435,491,502],
        ['Kitchen',496,593,369,395],
        ['Everyday entry',378,715,481,674],
        ['Powder room',562,703,513,666],
        ['Garage',471,825,530,1090],
        ['Flex',773,828,873,843]
      ],
      pictures: [
        ['arch',640,707,36,1], ['art',640,755,36,1],
        ['sunset',862,625,48,2], ['art',479,659,29,0],
        ['arch',811,746,42,0], ['sunset',868,746,42,0]
      ],
      items: [
        ['kitchen',319,371,378,405], ['sink',378,371,425,405],
        ['kitchen',425,371,482,405], ['kitchen',319,405,354,461,1],
        ['range',319,461,354,504,1], ['kitchen',319,504,354,567,1],
        ['fridge',319,567,362,618,1], ['island',413,463,471,565,1],
        ['dining',514,425,614,554],
        ['rug',700,408,884,584], ['sofa',688,426,739,559,1],
        ['coffee',766,456,809,529], ['media',892,423,912,566,3],
        ['chair',806,385,853,430,0], ['chair',800,552,847,598,2],
        ['side',693,392,720,419], ['plant',870,379,899,408],
        ['plant',867,584,899,616], ['plant',628,385,651,408],
        ['bench',320,633,344,670,1], ['desk',437,666,495,741,3],
        ['vanity',502,660,530,710,1], ['toilet',542,630,579,667],
        ['linen',591,630,633,649], ['linen',429,636,438,654,1],
        ['rug',778,790,886,903], ['desk',841,776,912,866,3],
        ['chair',756,864,801,910,1], ['side',808,893,834,919],
        ['plant',874,893,903,922], ['chest',322,787,349,916,1],
        ['table',501,753,622,787]
      ]
    },
    {
      label: 'Second floor', height: 8, pixelsPerFoot: 21.4,
      slabs: [[206,130,1017,856], [633,856,1017,878], [768,878,1017,898]],
      tile: [[485,133,700,402], [511,403,699,520], [522,615,655,851]],
      stairs: [833,483,1010,642],
      openings: [
        ['window',499,131,584,137], ['window',789,131,853,137], ['window',861,131,925,137],
        ['closed',1010,393,1017,456], ['window',1010,656,1017,719],
        ['window',860,892,924,898], ['window',683,870,725,877],
        ['window',206,368,213,432], ['window',206,625,213,688],
        ['door',710,478,763,485], ['door',697,229,703,278], ['door',482,219,488,268],
        ['door',498,289,547,296], ['door',624,167,673,174], ['door',584,399,633,406],
        ['door',582,519,632,525], ['door',448,519,501,525], ['door',375,519,424,525],
        ['door',452,611,506,618], ['door',224,611,273,618], ['door',588,611,645,618],
        ['door',784,519,826,525]
      ],
      rooms: [
        ['Loft',727,633,891,791],
        ['Owner’s Suite',758,439,967,304],
        ['Owner’s bath',656,226,527,314],
        ['Walk-in closet',425,240,235,183],
        ['Bedroom 3',465,467,295,377],
        ['Shared bath',605,497,538,445],
        ['Bedroom 2',470,668,345,803],
        ['Laundry',615,660,547,800]
      ],
      pictures: [
        ['sunset',1010,255,59,3], ['arch',1010,334,59,3],
        ['art',703,361,62,1], ['sunset',329,282,53,0],
        ['art',353,849,55,2], ['arch',659,735,62,1],
        ['sunset',659,808,62,1], ['art',545,525,40,0]
      ],
      items: [
        ['rug',809,203,990,403], ['bed',852,214,1009,377,3],
        ['side',963,154,1008,198], ['side',963,395,1008,440],
        ['bench',809,240,838,352,3], ['chest',704,306,741,419,1],
        ['plant',728,156,765,193], ['shower',489,138,594,195],
        ['vanity',564,293,696,333,2], ['toilet',499,345,544,398,2],
        ['linen',602,138,694,157], ['wardrobe',214,139,480,169],
        ['wardrobe',214,170,248,275,1], ['bench',275,249,405,275,2],
        ['rug',251,325,410,491], ['bed',276,283,390,434],
        ['side',224,284,263,322], ['side',405,284,444,322],
        ['chest',215,445,248,517,1], ['wardrobe',328,583,430,610,2],
        ['bath',516,414,568,516,1], ['vanity',657,407,696,517,3],
        ['toilet',644,344,696,390,3],
        ['rug',253,672,443,829], ['bed',294,699,418,848,2],
        ['side',236,805,278,847], ['side',434,805,476,847],
        ['chest',295,620,405,653,0], ['wardrobe',215,528,319,566],
        ['washer',525,746,580,797,1], ['washer',525,797,580,849,1],
        ['linen',526,651,578,678], ['linen',779,486,830,504],
        ['rug',740,663,958,868], ['sofa',741,677,801,843,1],
        ['coffee',840,730,897,810], ['media',980,734,1009,870,3],
        ['side',809,838,843,871], ['plant',934,839,975,880]
      ]
    }
  ]
}
