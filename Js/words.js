/**
 * THE LOOP — Word database
 * -------------------------------------------------------
 * Every category is a plain array of strings. To add a new
 * category, add a new key to WORD_BANK. To add words to an
 * existing category, push more strings into its array.
 * See README.md for the full guide.
 */

const WORD_BANK = {
  "Movies": [
    "Titanic", "Jaws", "Inception", "Gladiator", "Frozen", "Jumanji",
    "The Matrix", "Casablanca", "Psycho", "Rocky", "Up", "Coco",
    "The Godfather", "Jurassic Park", "Toy Story", "Avatar", "Shrek",
    "The Lion King", "Finding Nemo", "Back to the Future", "Grease",
    "The Shining", "Alien", "E.T.", "Home Alone", "Ghostbusters",
    "The Sixth Sense", "Die Hard", "Forrest Gump", "The Notebook",
    "Interstellar", "Whiplash", "Parasite", "La La Land", "Moana",
    "Spider-Man", "Black Panther", "The Dark Knight", "Pulp Fiction"
  ],
  "Celebrities": [
    "Beyoncé", "Tom Hanks", "Rihanna", "Dwayne Johnson", "Taylor Swift",
    "Leonardo DiCaprio", "Oprah Winfrey", "Will Smith", "Adele",
    "Keanu Reeves", "Zendaya", "Elon Musk", "Serena Williams",
    "Lionel Messi", "Cristiano Ronaldo", "Meryl Streep", "Jack Black",
    "Emma Watson", "Morgan Freeman", "Lady Gaga", "Drake", "Shakira",
    "Ryan Reynolds", "Scarlett Johansson", "Michael Jordan",
    "David Beckham", "Ed Sheeran", "Billie Eilish", "Steve Jobs",
    "Albert Einstein", "Barack Obama", "Queen Elizabeth II"
  ],
  "Animals": [
    "Elephant", "Penguin", "Giraffe", "Octopus", "Kangaroo", "Dolphin",
    "Tiger", "Panda", "Platypus", "Hedgehog", "Flamingo", "Koala",
    "Chameleon", "Sloth", "Peacock", "Otter", "Owl", "Cheetah",
    "Hippopotamus", "Jellyfish", "Raccoon", "Armadillo", "Seahorse",
    "Meerkat", "Toucan", "Bat", "Wolf", "Walrus", "Camel", "Gorilla"
  ],
  "Food": [
    "Pizza", "Sushi", "Tacos", "Pancakes", "Lasagna", "Ramen",
    "Chocolate Cake", "Hamburger", "Croissant", "Dumplings", "Curry",
    "Spaghetti", "Guacamole", "Paella", "Waffles", "Pretzel",
    "Burrito", "Falafel", "Risotto", "Hot Dog", "Churros", "Hummus",
    "Pad Thai", "Fried Chicken", "Donut", "Bagel", "Nachos",
    "Macarons", "Gelato", "Dim Sum"
  ]
};

// Order the categories appear in setup, plus a virtual "All Categories" mode.
const CATEGORY_ORDER = Object.keys(WORD_BANK);
