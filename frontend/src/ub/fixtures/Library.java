// Библиотека: перечисления, интерфейсы, записи, лямбды, try-with-resources.
package demo.library;

import java.io.BufferedReader;
import java.io.StringReader;
import java.util.ArrayList;
import java.util.List;

public class Library {
    enum Genre {
        NOVEL,
        SCIENCE
    }

    interface Item {
        String title();
    }

    record Book(String title, Genre genre) implements Item {
    }

    private final List<Book> books = new ArrayList<>();

    public Library() {
        books.add(new Book("Война и мир", Genre.NOVEL));
    }

    public long count(Genre genre) {
        return books.stream().filter(b -> b.genre() == genre).count();
    }

    public String describe(Genre genre) {
        switch (genre) {
            case NOVEL:
                return "роман";
            default:
                return "наука";
        }
    }

    public static void main(String[] args) throws Exception {
        Library lib = new Library();
        try (BufferedReader r = new BufferedReader(new StringReader("a\nb"))) {
            String line;
            while ((line = r.readLine()) != null) {
                System.out.println(line);
            }
        } catch (RuntimeException e) {
            System.err.println(e.getMessage());
        }
        for (int i = 0; i < 3; i++) {
            if (i % 2 == 0) {
                continue;
            }
            System.out.println(lib.count(Genre.NOVEL));
        }
    }
}
