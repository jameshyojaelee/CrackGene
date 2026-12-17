cask "pstash" do
  version "0.1.5"
  sha256 "79c30eaec64080322e314fbbcd8a33537c136e06f2c04abc04d1d4da6e0c9749"

  url "https://github.com/jameshyojaelee/pStash/releases/download/v#{version}/pStash_#{version}_universal.dmg"
  name "pStash"
  desc "Local-first, AI-native molecular biology, cloning & LIMS IDE"
  homepage "https://github.com/jameshyojaelee/pStash"

  depends_on macos: ">= :monterey"

  app "pStash.app"

  caveats <<~EOS
    Open-source pStash desktop builds are currently unsigned.
    If macOS Gatekeeper reports that pStash is damaged or cannot be opened, clear the quarantine flag once:
      xattr -cr /Applications/pStash.app
  EOS

  zap trash: [
    "~/Library/Application Support/org.pstash.app",
    "~/Library/Caches/org.pstash.app",
    "~/Library/Preferences/org.pstash.app.plist",
  ]
end
