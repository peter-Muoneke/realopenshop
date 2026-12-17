(() => {
  "use strict";

  const samples = [
    { id: "sample-1", type: "product", title: "Stoneware nesting bowl set", category: "Home & living", description: "A set of hand-finished bowls with soft glazes and natural variation.", price: "28000", currency: "NGN", seller: "Fern & Form", image: "images/stoneware-bowls.jpg" },
    { id: "sample-2", type: "product", title: "Floral still-life art print", category: "Art & crafts", description: "A richly detailed botanical still life for a colorful wall display.", price: "32000", currency: "NGN", seller: "June Studio", image: "images/floral-art.jpg" },
    { id: "sample-3", type: "service", title: "Garden planting refresh", category: "Home services", description: "Seasonal planting and a tidy-up to help your outdoor space feel loved.", price: "45000", currency: "NGN", priceUnit: "per visit", seller: "Green Thumb Neighbourhood", image: "images/garden-service.jpg" },
    { id: "sample-4", type: "product", title: "Woven statement handbag", category: "Fashion", description: "A structured woven bag with warm tones, sized for everyday outings.", price: "24000", currency: "NGN", seller: "Thread & Timber", image: "images/woven-handbag.jpg" },
    { id: "sample-5", type: "service", title: "One-to-one guitar lesson", category: "Lessons", description: "Relaxed beginner lessons, tailored to the songs you want to play.", price: "30000", currency: "NGN", priceUnit: "per hour", seller: "Sam's Music Room", image: "images/guitar-lesson.jpg" },
    { id: "sample-6", type: "product", title: "Fresh market salad bowl", category: "Food", description: "A colorful garden salad made with crisp seasonal produce.", price: "12000", currency: "NGN", seller: "Sunday Kitchen", image: "images/market-salad.jpg" },
    { id: "sample-7", type: "service", title: "Relaxing spa ritual", category: "Wellness", description: "A calming self-care session with warm towels and time to unwind.", price: "50000", currency: "NGN", priceUnit: "per session", seller: "Mira Wellness", image: "images/spa-ritual.jpg" },
    { id: "sample-8", type: "service", title: "Kitchen reset and clean", category: "Home services", description: "A thoughtful clean and tidy-up to make your kitchen feel fresh again.", price: "64000", currency: "NGN", priceUnit: "per visit", seller: "Clear Space Home Care", image: "images/kitchen-service.jpg" }
  ];

  const storageKey = "openshop-static-demo-v1";
  const emptyState = { version: 1, profiles: [], currentUserId: null, listings: [], threads: [], ratings: [] };
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  let state = { ...emptyState };
  let currentUser = null;
  let listings = [];
  let authMode = "signup";
  let signupRole = "buyer";
  let activeType = "all";
  let searchTerm = "";
  let pendingChatListingId = null;
  let activeThreadId = null;
  let selectedImageData = "";
  let storageIssue = "";

  const safeText = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);

  function makeId(prefix) {
    const id = window.crypto && typeof window.crypto.randomUUID === "function"
      ? window.crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    return `${prefix}-${id}`;
  }

  function readState() {
    const saved = window.localStorage.getItem(storageKey);
    if (!saved) return { ...emptyState };

    const parsed = JSON.parse(saved);
    if (!parsed || parsed.version !== 1 ||
        !Array.isArray(parsed.profiles) ||
        !Array.isArray(parsed.listings) ||
        !Array.isArray(parsed.threads) ||
        (parsed.ratings !== undefined && !Array.isArray(parsed.ratings))) {
      throw new Error("Saved demo data is invalid. Clear this site's browser data to start fresh.");
    }

    return {
      version: 1,
      profiles: parsed.profiles,
      currentUserId: parsed.currentUserId || null,
      listings: parsed.listings,
      threads: parsed.threads,
      ratings: parsed.ratings || []
    };
  }

  function updateState(change) {
    if (storageIssue) throw new Error(storageIssue);

    const next = JSON.parse(JSON.stringify(state));
    change(next);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
    } catch (error) {
      if (error && error.name === "QuotaExceededError") {
        throw new Error("This browser's local storage is full. Remove some demo listings or use a smaller photo.");
      }
      throw new Error("The browser could not save this demo data. Check browser storage settings and try again.");
    }

    state = next;
    currentUser = state.profiles.find((profile) => profile.id === state.currentUserId) || null;
    listings = state.listings;
  }

  function showStorageIssue(message) {
    storageIssue = message;
    const notice = $("#storageWarning");
    notice.textContent = message;
    notice.hidden = false;
  }

  function formatPrice(listing) {
    const amount = Number(listing.price);
    let display;
    try {
      display = new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: listing.currency || "NGN",
        maximumFractionDigits: 2
      }).format(amount);
    } catch {
      display = `${amount.toFixed(2)} ${safeText(listing.currency || "")}`;
    }
    return `${display}${listing.priceUnit ? ` <small>${safeText(listing.priceUnit)}</small>` : ""}`;
  }

  function openModal(backdrop) {
    $$(".modal-backdrop").forEach((item) => item.classList.remove("open"));
    backdrop.classList.add("open");
    const closeButton = $(".modal-close", backdrop);
    if (closeButton) closeButton.focus();
  }

  function closeModal(backdrop) {
    if (backdrop) backdrop.classList.remove("open");
  }

  function showError(element, message) {
    if (!element) return;
    element.textContent = message;
    element.classList.add("show");
  }

  function clearError(element) {
    if (!element) return;
    element.textContent = "";
    element.classList.remove("show");
  }

  function renderListings() {
    const normalizedTerm = searchTerm.trim().toLowerCase();
    const matching = [...listings, ...samples].filter((listing) => {
      const matchesType = activeType === "all" || listing.type === activeType;
      const matchesCategory = $("#categorySelect").value === "all" || listing.category === $("#categorySelect").value;
      const haystack = `${listing.title} ${listing.description} ${listing.seller} ${listing.category}`.toLowerCase();
      return matchesType && matchesCategory && (!normalizedTerm || haystack.includes(normalizedTerm));
    });

    $("#resultsLine").textContent = `${matching.length} ${matching.length === 1 ? "listing" : "listings"}${searchTerm ? ` for “${searchTerm}”` : ""}`;
    const grid = $("#listingGrid");
    if (!matching.length) {
      grid.innerHTML = '<div class="empty-state"><strong>No listings found just yet.</strong><p>Try another search or category, or create a local seller demo profile to add one.</p></div>';
      return;
    }

    grid.innerHTML = matching.map((listing) => {
      const photo = listing.image
        ? `<img src="${safeText(listing.image)}" alt="${safeText(listing.title)}" loading="lazy" decoding="async">`
        : "";
      const media = photo
        ? (/^images\/[A-Za-z0-9._-]+$/.test(listing.image)
          ? `<a class="listing-image-link" href="${safeText(listing.image)}" target="_blank" rel="noopener noreferrer" aria-label="Open full-size photo: ${safeText(listing.title)}">${photo}</a>`
          : photo)
        : '<div class="listing-placeholder" role="img" aria-label="Photo unavailable"></div>';
      const sampleTag = String(listing.id).startsWith("sample-") ? '<span class="sample-tag">Example</span>' : '<span class="sample-tag">Local demo</span>';
      return `<article class="listing-card">
        <div class="listing-media">${media}<span class="type-tag">${listing.type === "service" ? "Service" : "Product"}</span>${sampleTag}</div>
        <div class="card-content">
          <div class="category-label">${safeText(listing.category)}</div>
          <h3>${safeText(listing.title)}</h3>
          <p class="card-description">${safeText(listing.description)}</p>
          <div class="card-bottom"><div class="price-block"><span class="price-kind">${listing.type === "service" ? "Rate" : "Price"}</span><span class="price">${formatPrice(listing)}</span></div><span class="seller-name">${safeText(listing.seller)}</span></div>
          <button class="contact-btn" type="button" data-view-listing="${safeText(listing.id)}">View listing</button>
        </div>
      </article>`;
    }).join("");
  }

  function updateNav() {
    const nav = $("#navActions");
    if (!currentUser) {
      const switchButton = state.profiles.length
        ? '<button class="btn btn-light" type="button" data-open-auth="login">Switch</button>'
        : "";
      nav.innerHTML = `${switchButton}<button class="btn btn-primary btn-small" type="button" data-open-auth="signup">New profile</button>`;
      return;
    }

    const sellerAction = currentUser.role === "seller"
      ? '<button class="btn btn-outline btn-small" type="button" data-create-listing>＋ Add listing</button>'
      : "";
    const ratingsAction = currentUser.role === "buyer"
      ? '<button class="btn btn-outline btn-small" type="button" data-open-ratings>Ratings</button>'
      : "";
    nav.innerHTML = `<span class="seller-name">Demo: ${safeText(currentUser.name.split(" ")[0])} (${safeText(currentUser.role)})</span><button class="btn btn-outline btn-small" type="button" data-open-inbox>Inbox</button>${ratingsAction}${sellerAction}<button class="btn btn-light" type="button" data-open-auth="login">Switch</button><button class="btn btn-light" type="button" data-sign-out>Exit</button>`;
  }

  function openAuth(mode, role = "buyer") {
    authMode = mode === "login" ? "login" : "signup";
    signupRole = role === "seller" ? "seller" : "buyer";
    $("#authForm").reset();
    $("#authName").required = authMode === "signup";
    $("#nameField").hidden = authMode === "login";
    $("#signupRoleChoice").hidden = authMode === "login";
    $("#authProfileLabel").value = authMode === "login" && currentUser ? currentUser.label : "";
    $("#authTitle").textContent = authMode === "signup" ? "Create a demo profile" : "Switch demo profile";
    $("#authIntro").textContent = authMode === "signup"
      ? "Profiles are local labels, not real accounts. No password is requested or stored."
      : "Enter the label of a profile already saved in this browser. This does not verify identity.";
    $("#authSubmit").textContent = authMode === "signup"
      ? `Create ${signupRole} demo profile`
      : "Switch to local profile";
    $("#authSwitch").innerHTML = authMode === "signup"
      ? 'Already made a profile in this browser? <button class="text-button" type="button" data-auth-mode="login">Switch to it</button>'
      : 'Need another local profile? <button class="text-button" type="button" data-auth-mode="signup">Create one</button>';
    $$("[data-role]").forEach((button) => button.classList.toggle("active", button.dataset.role === signupRole));
    clearError($("#authError"));
    openModal($("#authBackdrop"));
  }

  function completeProfileSelection() {
    updateNav();
    closeModal($("#authBackdrop"));

    if (!pendingChatListingId) return;
    const listingId = pendingChatListingId;
    pendingChatListingId = null;
    if (currentUser && currentUser.role === "buyer") {
      startChat(listingId);
      return;
    }

    openListingDetails(listingId);
    showError($("#chatAvailability"), "Choose a buyer demo profile to start a local conversation.");
  }

  function handleAuth(event) {
    event.preventDefault();
    clearError($("#authError"));
    const label = $("#authProfileLabel").value.trim().toLowerCase();
    const existing = state.profiles.find((profile) => profile.label.toLowerCase() === label);

    if (authMode === "login") {
      if (!existing) {
        showError($("#authError"), "No local profile uses that label. Create a demo profile in this browser first.");
        return;
      }
      try {
        updateState((next) => {
          next.currentUserId = existing.id;
        });
        completeProfileSelection();
      } catch (error) {
        showError($("#authError"), error.message);
      }
      return;
    }

    if (existing) {
      showError($("#authError"), "A local profile already uses that label. Switch to it instead.");
      return;
    }

    const name = $("#authName").value.trim();
    if (!name || !label) {
      showError($("#authError"), "Enter a display name and demo profile label.");
      return;
    }

    const profile = {
      id: makeId("profile"),
      name,
      label,
      role: signupRole,
      createdAt: new Date().toISOString()
    };
    try {
      updateState((next) => {
        next.profiles.push(profile);
        next.currentUserId = profile.id;
      });
      completeProfileSelection();
    } catch (error) {
      showError($("#authError"), error.message);
    }
  }

  function updateListingPriceLabel() {
    const isService = $("#listingType").value === "service";
    $("#listingPriceLabel").textContent = isService ? "Service rate" : "Product price";
    $("#listingUnit").placeholder = isService ? "e.g. per hour" : "e.g. per item";
  }

  function openListingForm() {
    if (!currentUser || currentUser.role !== "seller") {
      openAuth("signup", "seller");
      return;
    }
    $("#listingForm").reset();
    updateListingPriceLabel();
    selectedImageData = "";
    $("#imagePreview").removeAttribute("src");
    $("#imagePreview").classList.remove("visible");
    clearError($("#listingError"));
    openModal($("#listingBackdrop"));
  }

  function compressImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("The selected photo could not be read."));
      reader.onload = () => {
        const image = new Image();
        image.onerror = () => reject(new Error("Choose a valid JPG, PNG, or WebP photo."));
        image.onload = () => {
          const scale = Math.min(1, 1100 / Math.max(image.naturalWidth, image.naturalHeight));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
          canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
          const context = canvas.getContext("2d");
          if (!context) {
            reject(new Error("This browser cannot resize the selected photo."));
            return;
          }

          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          let data = canvas.toDataURL("image/jpeg", 0.7);
          if (data.length > 420000) data = canvas.toDataURL("image/jpeg", 0.48);
          canvas.width = 0;
          canvas.height = 0;
          if (data.length > 500000) {
            reject(new Error("That photo is still too large for browser storage. Choose a smaller image."));
            return;
          }
          resolve(data);
        };
        image.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });
  }

  function handleCreateListing(event) {
    event.preventDefault();
    clearError($("#listingError"));
    if (!currentUser || currentUser.role !== "seller") {
      showError($("#listingError"), "Switch to a seller demo profile before saving a listing.");
      return;
    }
    if (!selectedImageData) {
      showError($("#listingError"), "Choose a photo and wait for its preview before saving.");
      return;
    }

    const paymentMethods = $$('input[name="listingPaymentMethod"]:checked').map((input) => input.value);
    const listing = {
      id: makeId("listing"),
      type: $("#listingType").value,
      title: $("#listingName").value.trim(),
      category: $("#listingCategory").value,
      description: $("#listingDescription").value.trim(),
      price: $("#listingPrice").value,
      currency: $("#listingCurrency").value.trim().toUpperCase(),
      priceUnit: $("#listingUnit").value.trim(),
      paymentMethods,
      seller: currentUser.name,
      sellerId: currentUser.id,
      image: selectedImageData,
      createdAt: new Date().toISOString()
    };

    try {
      updateState((next) => {
        next.listings.unshift(listing);
      });
      selectedImageData = "";
      closeModal($("#listingBackdrop"));
      renderListings();
      $("#market").scrollIntoView({ behavior: "smooth" });
    } catch (error) {
      showError($("#listingError"), error.message);
    }
  }

  function renderPaymentSection(listing) {
    const labels = { card: "Card", bank_transfer: "Bank transfer", usdt: "USDT" };
    const preferences = Array.isArray(listing.paymentMethods)
      ? listing.paymentMethods.map((method) => labels[method]).filter(Boolean)
      : [];
    const display = preferences.length ? preferences.map(safeText).join(", ") : "No preferences selected";
    return `<section class="listing-payment">
      <h3>Payment preferences</h3>
      <p class="account-note">Display only: ${display}. This demo has no checkout and does not process payments.</p>
    </section>`;
  }

  function openListingDetails(id) {
    const listing = [...listings, ...samples].find((item) => item.id === id);
    if (!listing) return;
    const isExample = String(listing.id).startsWith("sample-");
    const detailPhoto = listing.image
      ? `<img class="detail-image" src="${safeText(listing.image)}" alt="${safeText(listing.title)}">`
      : "";
    const picture = detailPhoto
      ? (/^images\/[A-Za-z0-9._-]+$/.test(listing.image)
        ? `<a class="detail-image-link" href="${safeText(listing.image)}" target="_blank" rel="noopener noreferrer" aria-label="Open full-size photo: ${safeText(listing.title)}">${detailPhoto}</a>`
        : detailPhoto)
      : '<div class="listing-placeholder detail-image-placeholder" role="img" aria-label="Photo unavailable"></div>';
    let chatAction = "";
    if (isExample) {
      chatAction = '<p class="account-note">Example listing only; it is not an available offer.</p>';
    } else if (!currentUser) {
      chatAction = `<button class="btn btn-primary" type="button" data-message-listing="${safeText(listing.id)}">Choose a buyer profile to message</button>`;
    } else if (currentUser.id === listing.sellerId) {
      chatAction = '<p class="account-note">This is your local demo listing.</p>';
    } else if (currentUser.role === "buyer") {
      chatAction = `<button class="btn btn-primary" type="button" data-start-chat="${safeText(listing.id)}">${listing.type === "service" ? "Message provider" : "Chat with seller"}</button>`;
    } else {
      chatAction = `<button class="btn btn-outline" type="button" data-message-listing="${safeText(listing.id)}">Switch to a buyer profile to message</button>`;
    }

    $("#detailContent").innerHTML = `<div class="eyebrow">${listing.type === "service" ? "Service" : "Product"} · ${safeText(listing.category)}</div>
      <h2 id="detailTitle">${safeText(listing.title)}</h2>${picture}
      <div class="modal-price"><span class="price-kind">${listing.type === "service" ? "Rate" : "Price"}</span>${formatPrice(listing)}</div>
      <p class="modal-detail">${safeText(listing.description)}</p>
      <p class="modal-detail"><strong>Seller:</strong> ${safeText(listing.seller)}</p>
      ${renderPaymentSection(listing)}
      ${chatAction}
      <div class="chat-error" id="chatAvailability" role="alert"></div>`;
    openModal($("#detailBackdrop"));
  }

  function startChat(listingId) {
    const listing = listings.find((item) => item.id === listingId);
    if (!listing) return;
    if (!currentUser || currentUser.role !== "buyer") {
      pendingChatListingId = listingId;
      openAuth("login");
      return;
    }
    if (currentUser.id === listing.sellerId) {
      showError($("#chatAvailability"), "Switch to a buyer demo profile to message this seller.");
      return;
    }

    let thread = state.threads.find((item) => item.listingId === listing.id && item.buyerId === currentUser.id);
    if (!thread) {
      thread = {
        id: makeId("thread"),
        listingId: listing.id,
        listingTitle: listing.title,
        buyerId: currentUser.id,
        buyerName: currentUser.name,
        sellerId: listing.sellerId,
        sellerName: listing.seller,
        messages: []
      };
      try {
        updateState((next) => {
          next.threads.unshift(thread);
        });
      } catch (error) {
        showError($("#chatAvailability"), error.message);
        return;
      }
    }
    activeThreadId = thread.id;
    openInbox(thread.id);
  }

  function getCurrentThreads() {
    if (!currentUser) return [];
    return state.threads.filter((thread) => thread.buyerId === currentUser.id || thread.sellerId === currentUser.id);
  }

  function renderChatPanel(thread) {
    const messageMarkup = thread.messages.length
      ? thread.messages.map((message) => {
        const sentByCurrentUser = message.senderId === currentUser.id;
        const time = new Date(message.createdAt).toLocaleString();
        return `<div class="message-bubble${sentByCurrentUser ? " mine" : ""}">
          <p>${safeText(message.body)}</p>
          <span>${safeText(message.senderName)} · ${safeText(time)}</span>
        </div>`;
      }).join("")
      : '<div class="chat-empty">This local conversation is ready. Send a message to try it.</div>';
    const otherName = currentUser.id === thread.sellerId ? thread.buyerName : thread.sellerName;
    return `<section class="chat-panel" aria-label="Local demo conversation">
      <div class="chat-header"><strong>${safeText(thread.listingTitle)}</strong><span>Demo chat with ${safeText(otherName)}</span></div>
      <div class="message-list" id="messageList" role="log" aria-live="polite">${messageMarkup}</div>
      <div class="chat-compose">
        <div class="chat-error" id="chatError" role="alert"></div>
        <form id="chatForm"><textarea id="chatMessage" maxlength="1000" required aria-label="Write a message" placeholder="Write a demo message…"></textarea><button class="btn btn-primary" type="submit">Send</button></form>
        <p class="chat-disclaimer">Saved only in this browser. It will not reach a real seller or another device.</p>
      </div>
    </section>`;
  }

  function renderInbox() {
    if (!currentUser) return;
    const threads = getCurrentThreads();
    if (!threads.some((thread) => thread.id === activeThreadId)) {
      activeThreadId = threads.length ? threads[0].id : null;
    }
    const selectedThread = threads.find((thread) => thread.id === activeThreadId);
    const threadItems = threads.length
      ? threads.map((thread) => {
        const otherName = currentUser.id === thread.sellerId ? thread.buyerName : thread.sellerName;
        const lastMessage = thread.messages.length ? thread.messages[thread.messages.length - 1].body : "Start a conversation";
        return `<button class="thread-item${thread.id === activeThreadId ? " active" : ""}" type="button" data-thread-id="${safeText(thread.id)}" aria-pressed="${thread.id === activeThreadId}">
          <strong>${safeText(thread.listingTitle)}</strong>
          <span>${safeText(otherName)}</span>
          <span>${safeText(lastMessage)}</span>
        </button>`;
      }).join("")
      : '<div class="chat-empty">No local demo conversations yet.</div>';
    const panel = selectedThread
      ? renderChatPanel(selectedThread)
      : '<div class="chat-panel"><div class="chat-empty">Create a buyer and seller demo profile in this browser, then start a conversation from one of your local listings.</div></div>';

    $("#inboxContent").innerHTML = `<div class="inbox-layout">
      <aside class="thread-sidebar"><h3>Local conversations</h3><div class="thread-list" id="threadList">${threadItems}</div></aside>
      ${panel}
    </div>`;
    const messageList = $("#messageList");
    if (messageList) messageList.scrollTop = messageList.scrollHeight;
  }

  function openInbox(threadId) {
    if (!currentUser) {
      openAuth("login");
      return;
    }
    if (threadId) activeThreadId = threadId;
    renderInbox();
    openModal($("#inboxBackdrop"));
  }

  function getSellerRatings(sellerId) {
    return state.ratings.filter((rating) => rating.sellerId === sellerId);
  }

  function renderRatingsDashboard(message = "") {
    const content = $("#ratingsContent");
    if (!currentUser || currentUser.role !== "buyer") {
      content.innerHTML = '<div class="empty-state"><strong>Buyer profile required</strong><p>Switch to a buyer demo profile to rate sellers.</p></div>';
      return;
    }

    const sellers = state.profiles.filter((profile) => profile.role === "seller" && profile.id !== currentUser.id);
    if (!sellers.length) {
      content.innerHTML = '<div class="empty-state"><strong>No sellers to rate yet</strong><p>Seller demo profiles created in this browser will appear here.</p></div>';
      return;
    }

    const cards = sellers.map((seller) => {
      const ratings = getSellerRatings(seller.id);
      const average = ratings.length
        ? (ratings.reduce((sum, rating) => sum + Number(rating.score), 0) / ratings.length).toFixed(1)
        : "No ratings yet";
      const currentRating = ratings.find((rating) => rating.buyerId === currentUser.id);
      const starOptions = [5, 4, 3, 2, 1].map((score) => `
        <label class="rating-star-option">
          <input type="radio" name="rating-score-${safeText(seller.id)}" value="${score}" required${currentRating && Number(currentRating.score) === score ? " checked" : ""}>
          <span aria-hidden="true">★</span><span class="visually-hidden">${score} ${score === 1 ? "star" : "stars"}</span>
        </label>`).join("");
      return `<article class="rating-card">
        <div class="rating-card-heading">
          <div><h3>${safeText(seller.name)}</h3><span class="rating-summary">${ratings.length ? `${average} ★ · ${ratings.length} ${ratings.length === 1 ? "rating" : "ratings"}` : average}</span></div>
        </div>
        <form class="rating-form" data-rating-form="${safeText(seller.id)}">
          <fieldset class="rating-stars"><legend>Your rating</legend><div class="rating-star-options">${starOptions}</div></fieldset>
          <label class="rating-comment-label" for="rating-comment-${safeText(seller.id)}">Feedback <span>(optional)</span></label>
          <textarea id="rating-comment-${safeText(seller.id)}" name="comment" maxlength="500" placeholder="Share what you liked about this seller.">${currentRating ? safeText(currentRating.comment || "") : ""}</textarea>
          <div class="form-error" role="alert"></div>
          <button class="btn btn-primary" type="submit">${currentRating ? "Update rating" : "Save rating"}</button>
        </form>
      </article>`;
    }).join("");
    content.innerHTML = `${message ? `<p class="ratings-status" role="status">${safeText(message)}</p>` : ""}<div class="ratings-list">${cards}</div>`;
  }

  function handleRatingSubmit(event) {
    event.preventDefault();
    const form = event.target;
    const errorBox = $(".form-error", form);
    clearError(errorBox);
    if (!currentUser || currentUser.role !== "buyer") {
      showError(errorBox, "Only a buyer demo profile can rate a seller.");
      return;
    }

    const sellerId = form.dataset.ratingForm;
    const seller = state.profiles.find((profile) => profile.id === sellerId && profile.role === "seller");
    if (!seller || seller.id === currentUser.id) {
      showError(errorBox, "This seller is no longer available to rate.");
      return;
    }
    const formData = new FormData(form);
    const score = Number(formData.get(`rating-score-${sellerId}`));
    if (!Number.isInteger(score) || score < 1 || score > 5) {
      showError(errorBox, "Choose a star rating from 1 to 5.");
      return;
    }

    const comment = String(formData.get("comment") || "").trim();
    try {
      updateState((next) => {
        const existing = next.ratings.find((rating) => rating.sellerId === sellerId && rating.buyerId === currentUser.id);
        if (existing) {
          existing.score = score;
          existing.comment = comment;
          existing.updatedAt = new Date().toISOString();
        } else {
          next.ratings.push({
            id: makeId("rating"),
            sellerId,
            sellerName: seller.name,
            buyerId: currentUser.id,
            buyerName: currentUser.name,
            score,
            comment,
            createdAt: new Date().toISOString()
          });
        }
      });
      renderRatingsDashboard("Your rating has been saved.");
    } catch (error) {
      showError(errorBox, error.message);
    }
  }

  function handleChatSend(event) {
    event.preventDefault();
    const errorBox = $("#chatError");
    clearError(errorBox);
    const body = $("#chatMessage").value.trim();
    if (!body || !activeThreadId || !currentUser) {
      showError(errorBox, "Write a message before sending.");
      return;
    }

    try {
      updateState((next) => {
        const thread = next.threads.find((item) => item.id === activeThreadId);
        if (!thread || (thread.buyerId !== currentUser.id && thread.sellerId !== currentUser.id)) {
          throw new Error("This local conversation is no longer available.");
        }
        thread.messages.push({
          id: makeId("message"),
          senderId: currentUser.id,
          senderName: currentUser.name,
          body,
          createdAt: new Date().toISOString()
        });
      });
      renderInbox();
    } catch (error) {
      showError(errorBox, error.message);
    }
  }

  function handleSubmit(event) {
    if (event.target.id === "authForm") {
      handleAuth(event);
      return;
    }
    if (event.target.id === "listingForm") {
      handleCreateListing(event);
      return;
    }
    if (event.target.id === "chatForm") {
      handleChatSend(event);
      return;
    }
    if (event.target.matches("[data-rating-form]")) {
      handleRatingSubmit(event);
      return;
    }
    if (event.target.id === "searchForm") {
      event.preventDefault();
      searchTerm = $("#searchInput").value;
      renderListings();
    }
  }

  function updateFilterButtons() {
    $$("[data-type-filter]").forEach((button) => button.classList.toggle("active", button.dataset.typeFilter === activeType));
  }

  function initializeMagneticButtons() {
    if (!window.matchMedia ||
        !window.matchMedia("(hover: hover) and (pointer: fine)").matches ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    $$(".hero-actions .magnetic-btn").forEach((button) => {
      const resetPosition = () => button.removeAttribute("data-magnetic-direction");
      button.addEventListener("pointermove", (event) => {
        if (event.pointerType === "touch") return;
        const bounds = button.getBoundingClientRect();
        const x = (event.clientX - bounds.left - bounds.width / 2) / bounds.width;
        const y = (event.clientY - bounds.top - bounds.height / 2) / bounds.height;
        if (Math.abs(x) < 0.15 && Math.abs(y) < 0.15) {
          resetPosition();
          return;
        }
        const angle = (Math.atan2(y, x) + Math.PI * 2) % (Math.PI * 2);
        const directions = ["e", "se", "s", "sw", "w", "nw", "n", "ne"];
        button.dataset.magneticDirection = directions[Math.round(angle / (Math.PI / 4)) % directions.length];
      });
      button.addEventListener("pointerleave", resetPosition);
      button.addEventListener("blur", resetPosition);
    });
  }

  document.addEventListener("click", (event) => {
    const target = event.target;
    const authButton = target.closest("[data-open-auth]");
    if (authButton) {
      openAuth(authButton.dataset.openAuth, authButton.dataset.signupRole || "buyer");
      return;
    }
    if (target.closest("[data-open-inbox]")) {
      openInbox();
      return;
    }
    if (target.closest("[data-open-ratings]")) {
      if (currentUser && currentUser.role === "buyer") {
        renderRatingsDashboard();
        openModal($("#ratingsBackdrop"));
      }
      return;
    }
    const modeButton = target.closest("[data-auth-mode]");
    if (modeButton) {
      openAuth(modeButton.dataset.authMode, signupRole);
      return;
    }
    const roleButton = target.closest("[data-role]");
    if (roleButton) {
      signupRole = roleButton.dataset.role;
      $$("[data-role]").forEach((button) => button.classList.toggle("active", button === roleButton));
      $("#authSubmit").textContent = `Create ${signupRole} demo profile`;
      return;
    }
    if (target.closest("[data-close-modal]")) {
      closeModal(target.closest(".modal-backdrop"));
      return;
    }
    if (target.classList.contains("modal-backdrop")) {
      closeModal(target);
      return;
    }
    const listingButton = target.closest("[data-view-listing]");
    if (listingButton) {
      openListingDetails(listingButton.dataset.viewListing);
      return;
    }
    const chatButton = target.closest("[data-start-chat]");
    if (chatButton) {
      startChat(chatButton.dataset.startChat);
      return;
    }
    const messageButton = target.closest("[data-message-listing]");
    if (messageButton) {
      pendingChatListingId = messageButton.dataset.messageListing;
      openAuth(currentUser ? "login" : "signup", "buyer");
      return;
    }
    const threadButton = target.closest("[data-thread-id]");
    if (threadButton) {
      activeThreadId = threadButton.dataset.threadId;
      renderInbox();
      return;
    }
    if (target.closest("[data-create-listing]")) {
      openListingForm();
      return;
    }
    if (target.closest("[data-sign-out]")) {
      try {
        updateState((next) => {
          next.currentUserId = null;
        });
        activeThreadId = null;
        updateNav();
      } catch (error) {
        showStorageIssue(error.message);
      }
      return;
    }
    const filterLink = target.closest("[data-filter-link]");
    if (filterLink) {
      activeType = filterLink.dataset.filterLink;
      updateFilterButtons();
      renderListings();
    }
  });

  document.addEventListener("click", (event) => {
    const filterButton = event.target.closest("[data-type-filter]");
    if (!filterButton) return;
    activeType = filterButton.dataset.typeFilter;
    updateFilterButtons();
    renderListings();
  });

  document.addEventListener("submit", handleSubmit);

  $("#searchInput").addEventListener("input", (event) => {
    searchTerm = event.target.value;
    renderListings();
  });
  $("#categorySelect").addEventListener("change", renderListings);
  $("#listingType").addEventListener("change", updateListingPriceLabel);
  $("#listingCurrency").addEventListener("input", (event) => {
    event.target.value = event.target.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3);
  });
  $("#listingImage").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    const preview = $("#imagePreview");
    selectedImageData = "";
    preview.classList.remove("visible");
    preview.removeAttribute("src");
    clearError($("#listingError"));
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
      showError($("#listingError"), "Choose a JPG, PNG, or WebP image up to 5 MB.");
      event.target.value = "";
      return;
    }
    try {
      selectedImageData = await compressImage(file);
      preview.src = selectedImageData;
      preview.classList.add("visible");
    } catch (error) {
      showError($("#listingError"), error.message);
      event.target.value = "";
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeModal($(".modal-backdrop.open"));
  });

  window.addEventListener("storage", (event) => {
    if (event.key !== storageKey) return;
    try {
      state = readState();
      currentUser = state.profiles.find((profile) => profile.id === state.currentUserId) || null;
      listings = state.listings;
      updateNav();
      renderListings();
      if ($("#inboxBackdrop").classList.contains("open")) renderInbox();
      if ($("#ratingsBackdrop").classList.contains("open")) renderRatingsDashboard();
    } catch (error) {
      showStorageIssue(error.message);
    }
  });

  try {
    state = readState();
    currentUser = state.profiles.find((profile) => profile.id === state.currentUserId) || null;
    listings = state.listings;
  } catch (error) {
    state = { ...emptyState };
    listings = [];
    showStorageIssue(error.message || "Browser storage is unavailable. The demo can only show example listings.");
  }
  initializeMagneticButtons();
  updateNav();
  renderListings();
})();
