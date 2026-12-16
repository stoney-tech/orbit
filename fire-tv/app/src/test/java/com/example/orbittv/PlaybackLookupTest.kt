package com.example.orbittv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PlaybackLookupTest {
    @Test fun episodeTitleYearsNeitherVerifyNorReject() {
        val target = TitleIdentity("The Office", 2005, 2, 1, null)
        for (title in listOf(" - 1984", " - 2001", ".Back.to.1984", ".2001.A.Space.Odyssey")) {
            val file = requireNotNull(fileIdentity("The.Office.S02E01${title}.1080p.mkv")) { title }
            assertEquals(title, PlayMatch.POSSIBLE, target.playMatch(file))
            assertEquals(title, PlayMatch.POSSIBLE, target.copy(year = 1984).playMatch(file))
            assertEquals(title, PlayMatch.POSSIBLE, target.copy(year = 2001).playMatch(file))
        }
        val dated = requireNotNull(fileIdentity("The.Office.2005.S02E01 - 1984.mkv"))
        assertEquals(PlayMatch.VERIFIED, target.playMatch(dated))
        assertNull(fileIdentity("The.Office.S02E01 - 02.mkv"))
    }

    @Test fun numericEpisodeTitlesRequireAnExplicitChoiceUnlessIndependentlyVerified() {
        val cases = java.io.File("../../tests/episode-matching.tsv").readLines().drop(1)
        for (row in cases) {
            val fields = row.split('\t')
            val target = VideoIdentity(fields[0], fields[1].toInt(), fields[2].toInt(), fields[3].toInt(),
                fields[4].takeUnless { it == "-" })
            val name = fields[6]
            val file = fileIdentity(name, fields[5].takeUnless { it == "-" }.orEmpty())
            val match = file?.let(target.match::playMatch)
            assertEquals(row, fields[7], match?.name?.lowercase() ?: "reject")
            if (match == PlayMatch.POSSIBLE) {
                val entry = MediaEntry(name, name, false, originalName = name)
                val candidate = PlaybackCandidate(entry, match, true, bytes = 500_000_000)
                assertEquals(row, PlayMatch.POSSIBLE, scopedFiles(target, listOf(candidate), emptySet()).single().match)
            }
        }
    }

    @Test fun ambiguousListingSurvivesAPlainFileNameButNeverOutranksVerifiedEvidence() {
        val target = VideoIdentity("Show", 1917, 1, 1)
        val plain = PlaybackCandidate(MediaEntry("plain", "Show.S01E01", false), PlayMatch.POSSIBLE, false,
            requiresChoice = true)
        assertEquals(PlayMatch.POSSIBLE, scopedFiles(target, listOf(plain), emptySet()).single().match)
        val dated = PlaybackCandidate(MediaEntry("dated", "Show.1917.S01E01", false), PlayMatch.VERIFIED, false)
        assertEquals(listOf(dated), scopedFiles(target, listOf(plain, dated), emptySet()))
    }

    @Test fun movieSequelEvidenceSurvivesFinalSelection() {
        for (row in java.io.File("../../tests/movie-sequels.tsv").readLines().drop(1)) {
            val (title, year, name, expected) = row.split('\t')
            val target = VideoIdentity(title, year.toInt())
            val match = fileIdentity(name)?.let(target.match::playMatch)
            assertEquals(name, expected, match?.name?.lowercase() ?: "reject")
            if (match == null) continue
            val candidate = PlaybackCandidate(MediaEntry(name, name, false, originalName = name),
                match, true, bytes = 500_000_000)
            assertEquals(name, match, scopedFiles(target, listOf(candidate), emptySet()).single().match)
        }
    }

    @Test fun movieTagsPreserveEligibilityWithoutVerifying() {
        for (row in java.io.File("../../tests/movie-tags.tsv").readLines().drop(1)) {
            val (title, year, name) = row.split('\t')
            val target = VideoIdentity(title, year.toInt())
            val match = fileIdentity(name)?.let(target.match::playMatch)
            assertEquals(name, PlayMatch.POSSIBLE, match)
            val candidate = PlaybackCandidate(MediaEntry(name, name, false, originalName = name),
                requireNotNull(match), true, bytes = 500_000_000)
            assertEquals(name, PlayMatch.VERIFIED, scopedFiles(target, listOf(candidate), emptySet()).single().match)
        }
        val literal = VideoIdentity("Madame Web", 2024)
        assertEquals(PlayMatch.VERIFIED, fileIdentity("Madame.Web.2024.mkv")?.let(literal.match::playMatch))
    }

    @Test fun remakesNeedIndependentEvidenceBeforeScopeResolution() {
        val dune = TitleIdentity("Dune", 2021, null, null, null)
        assertEquals(PlayMatch.POSSIBLE, dune.playMatch(requireNotNull(fileIdentity("Dune.1080p.BluRay.mkv"))))
        assertNull(dune.playMatch(requireNotNull(fileIdentity("Dune.1984.1080p.BluRay.mkv"))))
        assertEquals(PlayMatch.VERIFIED, dune.playMatch(requireNotNull(fileIdentity("Dune.2021.2160p.mkv"))))
        assertEquals(PlayMatch.VERIFIED, dune.playMatch(requireNotNull(fileIdentity("Dune.1080p.mkv", "Dune (2021)"))))

        val office = TitleIdentity("The Office", 2005, 1, 1, null)
        assertEquals(PlayMatch.POSSIBLE, office.playMatch(requireNotNull(fileIdentity("The.Office.S01E01.1080p.WEB-DL.mkv"))))
        assertEquals(PlayMatch.VERIFIED, office.playMatch(requireNotNull(fileIdentity("The.Office.2005.S01E01.1080p.mkv"))))
        assertNull(office.playMatch(requireNotNull(fileIdentity("The.Office.2001.S01E01.mkv"))))

        val doctor = TitleIdentity("Doctor Who", 2005, 1, 1, null)
        assertEquals(PlayMatch.POSSIBLE, doctor.playMatch(requireNotNull(fileIdentity("Doctor.Who.S01E01.720p.mkv"))))
        assertNull(doctor.playMatch(requireNotNull(fileIdentity("Doctor.Who.1963.S01E01.mkv"))))
        assertNull(doctor.playMatch(requireNotNull(fileIdentity("Doctor.Who.S01E01.mkv", "Doctor Who 1963"))))
        assertEquals(PlayMatch.VERIFIED, doctor.playMatch(requireNotNull(fileIdentity("Doctor.Who.S01E01.mkv", "Doctor Who (2005)"))))
        assertEquals(PlayMatch.VERIFIED, doctor.copy(imdb = "tt0436992")
            .playMatch(TitleIdentity("Doctor Who", null, 1, 1, "tt0436992")))
    }

    @Test fun movieSizeIsSecondaryOnlyAndUniquenessNeedsACompleteScope() {
        val target = VideoIdentity("Fresh Movie", 2026)
        val threshold = 100L * 1024 * 1024
        val small = PlaybackCandidate(MediaEntry("small", "Fresh Movie", false), PlayMatch.POSSIBLE,
            false, bytes = threshold - 1)
        val large = small.copy(entry = MediaEntry("large", "Fresh Movie", false), bytes = threshold)
        assertEquals(PlayMatch.POSSIBLE, scopedFiles(target, listOf(small), emptySet(), false).single().match)
        assertEquals(PlayMatch.VERIFIED, scopedFiles(target, listOf(large), emptySet(), false).single().match)
        assertEquals("large", scopedFiles(target, listOf(small, large), emptySet()).single().entry.uri)
        assertEquals(PlayMatch.POSSIBLE, scopedFiles(target, listOf(large), setOf(2002)).single().match)
        val file = requireNotNull(fileIdentity("Fresh.Movie.2002.mp4", "Fresh Movie (2026)"))
        assertEquals(2002, file.year)
        assertNull(target.match.playMatch(file))
    }

    @Test fun yearlessFilesAreResolvedAcrossTheScopeBeforeQualityRanking() {
        val target = VideoIdentity("Fresh Movie", 2024)
        fun candidate(name: String, wanted: VideoIdentity = target): PlaybackCandidate {
            val match = requireNotNull(wanted.match.playMatch(requireNotNull(fileIdentity(name))))
            return PlaybackCandidate(MediaEntry(name, name, false, originalName = name), match, true)
        }
        val plain = candidate("Fresh.Movie.mp4")
        val dated = candidate("Fresh.Movie.Group.2024.mp4")
        assertEquals(PlayMatch.VERIFIED, scopedFiles(target, listOf(plain), emptySet()).single().match)
        assertEquals(listOf(dated), scopedFiles(target, listOf(plain, dated), setOf(1984, 2024)))
        assertEquals(PlayMatch.POSSIBLE, scopedFiles(target, listOf(plain), setOf(1984)).single().match)
        val unknown = target.copy(year = null)
        val remakes = listOf(1984, 2024).map { candidate("Fresh.Movie.$it.mp4", unknown) }
        assertEquals(remakes, scopedFiles(unknown, remakes, emptySet()))
        val show = VideoIdentity("Orbit", 2024, 1, 2)
        val episode = candidate("Orbit.S01E02.mkv", show)
        assertEquals(PlayMatch.VERIFIED, scopedFiles(show, listOf(episode), emptySet()).single().match)
        for (bad in listOf("Fresh.Movies.2024", "Fresh.Movie.2.2024", "Fresh.Movie.Group.2023", "Fresh.Movie.1080p.2023"))
            assertNull(fileIdentity("$bad.mp4")?.let(target.match::playMatch))
    }

    @Test fun missingDiscoveryCredentialsExplainACompletedLibraryMiss() {
        val checked = listOf(ProviderSearchMethod.TORBOX, ProviderSearchMethod.TORBOX_API, ProviderSearchMethod.LOCAL)
        val external = listOf(SearchStep(ProviderSearchMethod.TORZNAB, SearchAvailability.DISABLED),
            SearchStep(ProviderSearchMethod.ORION, SearchAvailability.CREDENTIALS_MISSING),
            SearchStep(ProviderSearchMethod.AVAILABILITY, SearchAvailability.DISABLED))
        assertEquals("No matching file exists in your TorBox or device library. Discovery credentials are missing for Orion.",
            discoveryMissMessage(checked, external, configured = false))
        assertEquals("Orion skipped · Credentials missing", external[1].diagnostic)
    }

    @Test fun configuredButDisabledSourcesDoNotReadAsAnUnconfiguredSearch() {
        val checked = listOf(ProviderSearchMethod.LOCAL)
        val external = listOf(SearchStep(ProviderSearchMethod.TORZNAB, SearchAvailability.DISABLED))
        assertEquals("No matching file exists in your device library. External discovery is disabled.",
            discoveryMissMessage(checked, external, configured = true))
        assertEquals("No matching file exists in your device library. External discovery is disabled.",
            discoveryMissMessage(checked, external, configured = false))
    }

    @Test fun localCatalogueRejectionDoesNotCountAsACompletedExternalQuery() {
        val external = listOf(SearchStep(ProviderSearchMethod.BLENDER, SearchAvailability.READY))
        assertEquals("This title is outside the supported discovery catalogue.",
            discoveryMissMessage(emptyList(), external, configured = true, activity = setOf(DiscoveryActivity.OUTSIDE_CATALOGUE)))
        assertEquals("Search completed with zero matching discovery results.",
            discoveryMissMessage(emptyList(), external, configured = true,
                activity = setOf(DiscoveryActivity.OUTSIDE_CATALOGUE, DiscoveryActivity.QUERY_COMPLETED)))
    }

    @Test fun savedCatalogueMissReportsTheLocalSearch() {
        val external = listOf(SearchStep(ProviderSearchMethod.TORZNAB, SearchAvailability.READY))
        assertEquals("No matching references were found in the saved discovery catalogues.",
            discoveryMissMessage(emptyList(), external, configured = true, activity = setOf(DiscoveryActivity.SAVED_CATALOGUE_SEARCHED)))
    }

    @Test fun aMatchingFolderCanSupplyTheMissingYear() {
        val target = TitleIdentity("Orbit Archive", 2026, null, null, null)
        val found = requireNotNull(fileIdentity("Orbit.Archive.1080p.mp4", "Orbit Archive (2026)"))
        assertEquals(PlayMatch.VERIFIED, target.playMatch(found))
        assertEquals(PlayMatch.POSSIBLE, target.playMatch(requireNotNull(fileIdentity("Orbit.Archive.1080p.mp4"))))
        val earlier = requireNotNull(fileIdentity("Orbit.Archive.2002.1080p.mp4", "Orbit Archive (2026)"))
        assertEquals(2002, earlier.year)
        assertNull(target.playMatch(earlier))
        assertEquals(PlayMatch.VERIFIED, target.copy(year = 2002).playMatch(earlier))
        assertNull(target.playMatch(requireNotNull(fileIdentity("Orbit.Archive.2002.1080p.mp4"))))
    }

    @Test fun episodeFileVariantsIncludeSeasonPacksAndRejectAdjacentEpisodes() {
        val target = TitleIdentity("Orbit Archive", 2026, 2, 8, null)
        // Title-only episode names are held for review; an agreeing year (file or folder) verifies them.
        assertEquals(PlayMatch.POSSIBLE, target.playMatch(requireNotNull(fileIdentity("Orbit.Archive.2x08.mp4"))))
        assertEquals(PlayMatch.VERIFIED, target.playMatch(requireNotNull(fileIdentity("Orbit.Archive.2026.2x08.mp4"))))
        assertEquals(PlayMatch.POSSIBLE, target.playMatch(requireNotNull(fileIdentity("S02E08.mp4", "Orbit Archive Season 02"))))
        assertEquals(PlayMatch.VERIFIED, target.playMatch(requireNotNull(fileIdentity("S02E08.mp4", "Orbit Archive (2026) Season 02"))))
        assertEquals(PlayMatch.VERIFIED, target.playMatch(requireNotNull(
            fileIdentity("Episode 08.mp4", "Orbit Archive (2026)", "Season 02"))))
        assertNull(target.playMatch(requireNotNull(fileIdentity("Orbit.Archive.2x07.mp4"))))
        assertNull(fileIdentity("Orbit.Archive.S02E08E09.1080p.mp4"))
        assertNull(fileIdentity("Orbit.Archive.S02E08.Sample.1080p.mp4"))
    }

    @Test fun rejectSimilarTitlesSequelsAndConflictingYears() {
        val movie = TitleIdentity("Dune", 2021, null, null, "tt0123456")
        for (file in listOf("Dunes.2021.mkv", "Dune.II.2021.mkv", "Dune.2021.Part.2.mkv"))
            assertNull(fileIdentity(file)?.let(movie::playMatch))
        assertNull(movie.playMatch(movie.copy(year = 1984)))
        val show = VideoIdentity("Archive", 2026, 1, 2, tmdb = 520)
        assertNull(show.playMatch(show.copy(year = 1999)))
        val partial = show.copy(episode = null)
        assertNull(partial.playMatch(partial))
        assertNull(partial.match.playMatch(partial.match))
        assertNull(fileIdentity("Archive.2026.S01E02.S01E03.mkv"))
    }

    @Test fun sameNameWorksWithoutAnAgreeingYearAreHeldForReview() {
        val dune = TitleIdentity("Dune", 2021, null, null, null)
        assertEquals(PlayMatch.POSSIBLE, dune.playMatch(requireNotNull(fileIdentity("Dune.1080p.BluRay.mkv"))))
        assertNull(dune.playMatch(requireNotNull(fileIdentity("Dune.1984.1080p.BluRay.mkv"))))
        assertEquals(PlayMatch.VERIFIED, dune.playMatch(requireNotNull(fileIdentity("Dune.2021.2160p.mkv"))))
        assertEquals(PlayMatch.VERIFIED, dune.playMatch(requireNotNull(fileIdentity("Dune.1080p.mkv", "Dune (2021)"))))

        val office = TitleIdentity("The Office", 2005, 1, 1, null)
        assertEquals(PlayMatch.POSSIBLE, office.playMatch(requireNotNull(fileIdentity("The.Office.S01E01.1080p.WEB-DL.mkv"))))
        assertEquals(PlayMatch.VERIFIED, office.playMatch(requireNotNull(fileIdentity("The.Office.2005.S01E01.1080p.mkv"))))
        assertNull(office.playMatch(requireNotNull(fileIdentity("The.Office.2001.S01E01.mkv"))))

        val doctor = TitleIdentity("Doctor Who", 2005, 1, 1, null)
        assertEquals(PlayMatch.POSSIBLE, doctor.playMatch(requireNotNull(fileIdentity("Doctor.Who.S01E01.720p.mkv"))))
        assertNull(doctor.playMatch(requireNotNull(fileIdentity("Doctor.Who.1963.S01E01.mkv"))))
        assertNull(doctor.playMatch(requireNotNull(fileIdentity("Doctor.Who.S01E01.mkv", "Doctor Who 1963"))))
        assertEquals(PlayMatch.VERIFIED, doctor.playMatch(requireNotNull(fileIdentity("Doctor.Who.S01E01.mkv", "Doctor Who (2005)"))))
        assertEquals(PlayMatch.VERIFIED, doctor.copy(imdb = "tt0436992")
            .playMatch(TitleIdentity("Doctor Who", null, 1, 1, "tt0436992")))
    }

    @Test fun normalizedTitlesDoNotOverrideAnExplicitIdentityConflict() {
        val first = TitleIdentity("L’été d’Orbit", 2026, null, null, "tt0123456")
        val second = TitleIdentity("Lete dOrbit", 2026, null, null, null)
        assertEquals(PlayMatch.VERIFIED, first.playMatch(second))
        assertNull(first.playMatch(second.copy(imdb = "tt1111111")))
        assertNull(first.playMatch(second.copy(year = 2021)))
    }

    @Test fun catalogueIdsKeepAnAlreadyLinkedFilePlayableAfterDisplayNameChanges() {
        val expected = VideoIdentity("Localized Title", 2026, 2, 8, tmdb = 520)
        val saved = VideoIdentity("Earlier Name", 2026, 2, 8, tmdb = 520)
        assertEquals(PlayMatch.VERIFIED, expected.playMatch(saved))
        assertNull(expected.playMatch(saved.copy(episode = 9)))
        assertNull(expected.playMatch(saved.copy(tmdb = 521)))
    }

    @Test fun continueWatchingGroupsOldFilesByWorkAndKeepsConflictingIdsSeparate() {
        val old = MediaEntry("content://fixture/1", "Orbit Film (2026)", false,
            originalName = "Orbit.Film.2026.1080p.WEBRip.mp4")
        val otherCopy = old.copy(uri = "content://fixture/2", originalName = "Orbit Film 2026 2160p REMUX.mkv")
        val movie = old.copy(uri = "content://fixture/3",
            videoIdentity = VideoIdentity("Orbit Film", 2026, imdb = "tt0123456"))
        val different = movie.copy(uri = "content://fixture/4",
            videoIdentity = VideoIdentity("Orbit Film", 2026, imdb = "tt0654321"))
        val original = continueWatchingKeys(listOf(old, otherCopy, movie))
        assertEquals(original[old.id], original[otherCopy.id])
        assertEquals(original[old.id], original[movie.id])
        val conflict = continueWatchingKeys(listOf(old, movie, different))
        assertEquals(old.id, conflict[old.id])
        assertEquals("tt0123456:movie", conflict[movie.id])
        assertEquals("tt0654321:movie", conflict[different.id])
    }

    @Test fun continueWatchingLinksCatalogueIdsAcrossEpisodesOnlyWithAnExplicitAssociation() {
        val seasonOne = MediaEntry("content://fixture/1", "Orbit Show", false,
            videoIdentity = VideoIdentity("Orbit Show", 2026, 1, 1, "tt0123456", 19))
        val seasonTwo = MediaEntry("content://fixture/2", "Renamed Show", false,
            videoIdentity = VideoIdentity("Renamed Show", 2026, 2, 1, tmdb = 19))
        val movie = MediaEntry("content://fixture/3", "Renamed Show", false,
            videoIdentity = VideoIdentity("Renamed Show", 2026, tmdb = 19))
        val matched = continueWatchingKeys(listOf(seasonOne, seasonTwo, movie))
        assertEquals("tt0123456:show", matched[seasonTwo.id])
        assertEquals("tmdb:19:movie", matched[movie.id])
    }
}
