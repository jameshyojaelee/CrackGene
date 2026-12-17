cask "pstash" do
  version "0.2.0"
  # Update sha256 from release asset digest on each version bump
  sha256 "e58cfc74667b17643a269823326a2ad008f8caa574cf28ab08dbe88dc3209ddb"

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
